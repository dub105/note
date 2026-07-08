import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Upload,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Save,
  Download,
  FolderOpen,
  Trash2,
  Check,
  Image as ImageIcon,
  Pencil,
  Type,
  Eraser,
  Undo2,
  Loader2,
} from "lucide-react";

// ---------- helpers ----------
const slugify = (s) =>
  (s || "untitled")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\w\-一-龠ぁ-んァ-ヶー]/g, "");

const STORAGE_PREFIX = "lecture:";
const PDFJS_VERSION = "3.11.174";

// Pen colors: fine-line ink. Marker colors: wide, translucent highlighter strokes.
const PEN_COLORS = [
  { color: "#182338", label: "紺" },
  { color: "#c23b33", label: "赤" },
  { color: "#2b5a8c", label: "青" },
  { color: "#3f7d5c", label: "緑" },
  { color: "#6b4c9a", label: "紫" },
];
const MARKER_COLORS = [
  { color: "#f2c230", label: "黄マーカー" },
  { color: "#e8823a", label: "オレンジマーカー" },
  { color: "#e0668f", label: "ピンクマーカー" },
  { color: "#5ec9b0", label: "ミントマーカー" },
];

const emptySlideData = () => ({
  cueText: "",
  notesText: "",
  cueStrokes: [],
  notesStrokes: [],
  slideStrokes: [],
});

function waitForPdfJs(timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (window.pdfjsLib) return resolve(window.pdfjsLib);
      if (Date.now() - start > timeoutMs) return reject(new Error("pdfjs load timeout"));
      setTimeout(check, 150);
    };
    check();
  });
}

// ---------- handwriting / annotation pad ----------
// Coordinates are stored normalized (0-1) relative to the container so
// marks stay aligned with the underlying content even if the box resizes.
function DrawingPad({ strokes, onChange, compact, placeholder, overlay, interactive = true, customColors = [], onAddColor, onRemoveColor }) {
  const containerRef = useRef(null);
  const [size, setSize] = useState({ w: 300, h: 200 });
  const [tool, setTool] = useState({ mode: "pen", color: "#182338", width: 2.2 });
  const drawingRef = useRef(null);
  const [toolbarOpen, setToolbarOpen] = useState(true);
  const [, bump] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        setSize({ w: Math.max(width, 10), h: Math.max(height, 10) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const getPoint = (e) => {
    const rect = containerRef.current.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    };
  };

  const toPx = (pt) => ({ x: pt.x * size.w, y: pt.y * size.h });

  const eraseAt = (pNorm) => {
    const threshold = 16;
    const clickPx = toPx(pNorm);
    const idx = strokes.findIndex((s) =>
      s.points.some((pt) => {
        const ptPx = toPx(pt);
        return Math.hypot(ptPx.x - clickPx.x, ptPx.y - clickPx.y) < threshold;
      })
    );
    if (idx !== -1) {
      const next = strokes.slice();
      next.splice(idx, 1);
      onChange(next);
    }
  };

  const handlePointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = getPoint(e);
    if (tool.mode === "eraser") {
      eraseAt(p);
      drawingRef.current = { erasing: true };
      return;
    }
    drawingRef.current = { points: [p], color: tool.color, width: tool.width };
    bump((n) => n + 1);
  };

  const handlePointerMove = (e) => {
    if (!drawingRef.current) return;
    const p = getPoint(e);
    if (drawingRef.current.erasing) {
      eraseAt(p);
      return;
    }
    drawingRef.current.points.push(p);
    bump((n) => n + 1);
  };

  const handlePointerUp = () => {
    if (drawingRef.current && !drawingRef.current.erasing && drawingRef.current.points.length > 1) {
      onChange([...strokes, drawingRef.current]);
    }
    drawingRef.current = null;
    bump((n) => n + 1);
  };

  const undo = () => onChange(strokes.slice(0, -1));
  const clear = () => onChange([]);

  const toPath = (points) =>
    points
      .map((p, i) => `${i === 0 ? "M" : "L"}${(p.x * size.w).toFixed(1)},${(p.y * size.h).toFixed(1)}`)
      .join(" ");

  return (
    <div
      className={`draw-pad-wrap ${overlay ? "overlay-mode" : ""}`}
      style={overlay ? { pointerEvents: interactive ? "auto" : "none" } : undefined}
    >
      {interactive && (
        <div className={`draw-toolbar ${overlay ? "floating" : ""}`}>
          {!overlay && (
            <button
              className="tool-btn toolbar-collapse"
              onClick={() => setToolbarOpen((v) => !v)}
              title={toolbarOpen ? "ツールバーを隠す" : "ツールバーを表示"}
            >
              {toolbarOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          )}
          {(overlay || toolbarOpen) && (
            <>
              {PEN_COLORS.map((c) => (
                <button
                  key={c.color}
                  className={`tool-btn ${tool.mode === "pen" && tool.color === c.color && tool.width <= 4 ? "active" : ""}`}
                  onClick={() => setTool({ mode: "pen", color: c.color, width: tool.width > 4 ? 2.2 : tool.width })}
                  title={`ペン(${c.label})`}
                >
                  <span className="swatch" style={{ background: c.color }} />
                </button>
              ))}
              <span className="tool-sep" />
              {MARKER_COLORS.map((c) => (
                <button
                  key={c.color}
                  className={`tool-btn ${tool.mode === "pen" && tool.color === c.color && tool.width > 4 ? "active" : ""}`}
                  onClick={() => setTool({ mode: "pen", color: c.color, width: 9 })}
                  title={c.label}
                >
                  <span className="swatch marker-swatch" style={{ background: c.color }} />
                </button>
              ))}
              <label className="tool-btn rainbow-label" title="色を追加">
                <span className="swatch rainbow-swatch" />
                <input
                  type="color"
                  className="hidden-color-input"
                  value={tool.color}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTool((t) => ({ mode: "pen", color: val, width: t.width > 4 ? 9 : 2.2 }));
                    onAddColor && onAddColor(val);
                  }}
                />
              </label>
              {customColors.map((c) => (
                <span key={c} className="custom-swatch-wrap">
                  <button
                    className={`tool-btn ${tool.mode === "pen" && tool.color === c ? "active" : ""}`}
                    onClick={() => setTool((t) => ({ mode: "pen", color: c, width: t.width > 4 ? 9 : 2.2 }))}
                    title="追加した色"
                  >
                    <span className="swatch" style={{ background: c }} />
                  </button>
                  {onRemoveColor && (
                    <button
                      className="swatch-remove"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveColor(c);
                      }}
                      title="この色を削除"
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
              {!compact && (
                <>
                  <button className={`tool-btn text-btn ${tool.width === 1.2 ? "active" : ""}`} onClick={() => setTool((t) => ({ ...t, mode: "pen", width: 1.2 }))} title="細字">S</button>
                  <button className={`tool-btn text-btn ${tool.width === 4 ? "active" : ""}`} onClick={() => setTool((t) => ({ ...t, mode: "pen", width: 4 }))} title="太字">L</button>
                </>
              )}
              <button className={`tool-btn ${tool.mode === "eraser" ? "active" : ""}`} onClick={() => setTool((t) => ({ ...t, mode: "eraser" }))} title="消しゴム">
                <Eraser size={13} />
              </button>
              <span className="tool-sep" />
              <button className="tool-btn" onClick={undo} title="ひとつ戻す">
                <Undo2 size={13} />
              </button>
              <button className="tool-btn" onClick={clear} title="全消去">
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>
      )}
      <div
        className="draw-surface"
        ref={containerRef}
        style={{ pointerEvents: interactive ? "auto" : "none" }}
        onPointerDown={interactive ? handlePointerDown : undefined}
        onPointerMove={interactive ? handlePointerMove : undefined}
        onPointerUp={interactive ? handlePointerUp : undefined}
        onPointerLeave={interactive ? handlePointerUp : undefined}
      >
        {!overlay && strokes.length === 0 && !drawingRef.current && <div className="draw-placeholder">{placeholder}</div>}
        <svg width={size.w} height={size.h} style={{ touchAction: "none" }}>
          {strokes.map((s, i) => (
            <path key={i} d={toPath(s.points)} stroke={s.color} strokeWidth={s.width} fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={s.width > 5 ? 0.45 : 1} />
          ))}
          {drawingRef.current && drawingRef.current.points && (
            <path
              d={toPath(drawingRef.current.points)}
              stroke={drawingRef.current.color}
              strokeWidth={drawingRef.current.width}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={drawingRef.current.width > 5 ? 0.45 : 1}
            />
          )}
        </svg>
      </div>
    </div>
  );
}

export default function LectureNotebook() {
  const [lectureTitle, setLectureTitle] = useState("病理学_第1回");
  const [titleDraft, setTitleDraft] = useState("病理学_第1回");
  const [slides, setSlides] = useState([]);
  const [current, setCurrent] = useState(0);
  const [slideData, setSlideData] = useState({});
  const [summary, setSummary] = useState("");
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [savedList, setSavedList] = useState([]);
  const [showLoadPanel, setShowLoadPanel] = useState(false);
  const [saveState, setSaveState] = useState("idle");
  const [cueMode, setCueMode] = useState("draw");
  const [notesMode, setNotesMode] = useState("draw");
  const [slideAnnotate, setSlideAnnotate] = useState(false);
  const [customColors, setCustomColors] = useState([]);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const fileInputRef = useRef(null);
  const saveTimer = useRef(null);
  const loadedOnce = useRef(false);

  useEffect(() => {
    if (window.pdfjsLib || document.getElementById("pdfjs-script")) return;
    const script = document.createElement("script");
    script.id = "pdfjs-script";
    script.src = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.js`;
    script.onload = () => {
      if (window.pdfjsLib) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.js`;
      }
    };
    document.body.appendChild(script);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await window.storage.get("palette:custom", false);
        if (res && res.value) setCustomColors(JSON.parse(res.value));
      } catch (e) {
        // no custom palette saved yet
      }
    })();
  }, []);

  const persistPalette = async (colors) => {
    try {
      await window.storage.set("palette:custom", JSON.stringify(colors), false);
    } catch (e) {
      // ignore save failure, palette still works for this session
    }
  };

  const addCustomColor = (hex) => {
    setCustomColors((prev) => {
      if (prev.includes(hex)) return prev;
      const next = [...prev, hex].slice(-12); // keep the most recent 12
      persistPalette(next);
      return next;
    });
  };

  const removeCustomColor = (hex) => {
    setCustomColors((prev) => {
      const next = prev.filter((c) => c !== hex);
      persistPalette(next);
      return next;
    });
  };

  const refreshSavedList = useCallback(async () => {
    try {
      const res = await window.storage.list(STORAGE_PREFIX, false);
      setSavedList(res?.keys || []);
    } catch (e) {
      setSavedList([]);
    }
  }, []);

  useEffect(() => {
    refreshSavedList();
  }, [refreshSavedList]);

  const loadLecture = useCallback(async (title) => {
    const key = STORAGE_PREFIX + slugify(title);
    try {
      const res = await window.storage.get(key, false);
      if (res && res.value) {
        const parsed = JSON.parse(res.value);
        setLectureTitle(parsed.lectureTitle || title);
        setTitleDraft(parsed.lectureTitle || title);
        setSlideData(parsed.slideData || {});
        setSummary(parsed.summary || "");
        setCurrent(0);
      }
    } catch (e) {
      // fresh lecture
    }
    setShowLoadPanel(false);
  }, []);

  useEffect(() => {
    if (!loadedOnce.current) {
      loadedOnce.current = true;
      loadLecture(lectureTitle);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scheduleSave = useCallback(() => {
    setSaveState("saving");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      const key = STORAGE_PREFIX + slugify(lectureTitle);
      const payload = JSON.stringify({
        lectureTitle,
        slideData,
        summary,
        updatedAt: new Date().toISOString(),
      });
      try {
        await window.storage.set(key, payload, false);
        setSaveState("saved");
        refreshSavedList();
      } catch (e) {
        setSaveState("idle");
      }
    }, 700);
  }, [lectureTitle, slideData, summary, refreshSavedList]);

  useEffect(() => {
    scheduleSave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slideData, summary, lectureTitle]);

  const handleFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setPdfError("");
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    const pdfFiles = files.filter((f) => f.type === "application/pdf");

    const imageSlides = await Promise.all(
      imageFiles.map(
        (f) =>
          new Promise((resolve) => {
            const r = new FileReader();
            r.onload = () => resolve({ id: `${Date.now()}-${Math.random()}`, src: r.result });
            r.readAsDataURL(f);
          })
      )
    );

    let pdfSlides = [];
    if (pdfFiles.length) {
      setPdfLoading(true);
      try {
        const pdfjsLib = await waitForPdfJs();
        for (const file of pdfFiles) {
          const buf = await file.arrayBuffer();
          const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
          for (let i = 1; i <= pdf.numPages; i++) {
            const page = await pdf.getPage(i);
            const viewport = page.getViewport({ scale: 1.6 });
            const canvas = document.createElement("canvas");
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            const ctx = canvas.getContext("2d");
            await page.render({ canvasContext: ctx, viewport }).promise;
            pdfSlides.push({ id: `${Date.now()}-${Math.random()}`, src: canvas.toDataURL("image/png") });
          }
        }
      } catch (e) {
        setPdfError("PDFの読み込みに失敗しました。もう一度お試しください。");
      }
      setPdfLoading(false);
    }

    setSlides((prev) => [...prev, ...imageSlides, ...pdfSlides]);
  };

  const currentData = slideData[current] || emptySlideData();
  const updateCurrent = (field, value) => {
    setSlideData((prev) => ({
      ...prev,
      [current]: { ...emptySlideData(), ...(prev[current] || {}), [field]: value },
    }));
  };

  const goto = (idx) => {
    if (idx < 0 || idx >= Math.max(slides.length, 1)) return;
    setCurrent(idx);
  };

  const removeSlide = (idx) => {
    setSlides((prev) => prev.filter((_, i) => i !== idx));
    setSlideData((prev) => {
      const next = {};
      Object.keys(prev).forEach((k) => {
        const ki = Number(k);
        if (ki < idx) next[ki] = prev[ki];
        else if (ki > idx) next[ki - 1] = prev[ki];
      });
      return next;
    });
    setCurrent((c) => Math.max(0, Math.min(c, slides.length - 2)));
  };

  const exportText = () => {
    let out = `# ${lectureTitle}\n\n`;
    const count = Math.max(slides.length, Object.keys(slideData).length);
    let hasHandwriting = false;
    for (let i = 0; i < count; i++) {
      const d = slideData[i] || emptySlideData();
      if ((d.cueStrokes || []).length || (d.notesStrokes || []).length || (d.slideStrokes || []).length) hasHandwriting = true;
      if (!d.cueText && !d.notesText) continue;
      out += `## Slide ${i + 1}\n`;
      if (d.cueText) out += `**Cue:** ${d.cueText}\n\n`;
      if (d.notesText) out += `${d.notesText}\n\n`;
    }
    out += `## Summary\n${summary || "(未記入)"}\n`;
    if (hasHandwriting) {
      out += `\n> 手書き・マーカー部分はこのテキストファイルには含まれません。アプリ内で確認してください。\n`;
    }
    const blob = new Blob([out], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slugify(lectureTitle)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const total = slides.length;
  const lapLabel = total > 0 ? `LAP ${String(current + 1).padStart(2, "0")}/${String(total).padStart(2, "0")}` : "LAP --/--";

  return (
    <div className="app-root">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=IBM+Plex+Mono:wght@500;600&family=Zilla+Slab:ital,wght@0,400;0,600;1,400&display=swap');

        :root{
          --ink-navy:#182338;
          --navy-deep:#0f1728;
          --paper:#f2f3ee;
          --paper-line:#dcded6;
          --cornell-red:#c23b33;
          --signal-yellow:#f2c230;
          --graphite:#5a6070;
        }
        *{box-sizing:border-box;}
        .app-root{
          min-height:100vh;
          background:var(--navy-deep);
          color:var(--paper);
          font-family:'Space Grotesk', system-ui, sans-serif;
          display:flex;
          flex-direction:column;
        }
        .header{
          background:var(--ink-navy);
          border-bottom:3px solid var(--signal-yellow);
          padding:10px 16px;
          display:flex;
          align-items:center;
          gap:10px;
          flex-wrap:wrap;
        }
        .title-input{
          background:transparent;
          border:none;
          border-bottom:2px solid transparent;
          color:var(--paper);
          font-family:'Space Grotesk',sans-serif;
          font-weight:600;
          font-size:15px;
          padding:4px 2px;
          min-width:140px;
          max-width:220px;
        }
        .title-input:focus{ outline:none; border-bottom-color:var(--signal-yellow); }
        .save-pill{
          display:flex;align-items:center;gap:5px;
          font-family:'IBM Plex Mono',monospace;
          font-size:11px;
          color: #9aa1b0;
          padding:3px 8px;
          border-radius:999px;
          border:1px solid #333d54;
        }
        .save-pill.saved{ color:var(--signal-yellow); border-color:var(--signal-yellow); }
        .header-spacer{ flex:1; }
        .icon-btn{
          display:flex;align-items:center;gap:6px;
          background:transparent;
          border:1px solid #333d54;
          color:var(--paper);
          padding:6px 10px;
          border-radius:6px;
          font-family:'Space Grotesk',sans-serif;
          font-size:12px;
          font-weight:600;
          cursor:pointer;
          transition: border-color .15s, color .15s;
        }
        .icon-btn:hover{ border-color:var(--signal-yellow); color:var(--signal-yellow); }
        .load-panel{
          position:absolute; top:56px; right:16px; z-index:20;
          background:var(--ink-navy);
          border:1px solid #333d54;
          border-radius:8px;
          min-width:220px;
          max-height:260px;
          overflow-y:auto;
          box-shadow:0 8px 24px rgba(0,0,0,.4);
        }
        .load-item{
          padding:9px 12px;
          font-family:'IBM Plex Mono',monospace;
          font-size:12px;
          cursor:pointer;
          border-bottom:1px solid #262f45;
          display:flex; justify-content:space-between; align-items:center;
        }
        .load-item:hover{ background:#212c47; color:var(--signal-yellow); }
        .body{
          flex:1;
          display:flex;
          gap:0;
          min-height:0;
        }
        @media (max-width:860px){ .body{ flex-direction:column; } }
        .slide-pane{
          background:var(--navy-deep);
          padding:14px 16px 10px;
          display:flex;
          flex-direction:column;
          width:44%;
          min-width:0;
        }
        @media (max-width:860px){ .slide-pane{ width:100%; } }
        .lap-readout{
          font-family:'IBM Plex Mono',monospace;
          font-size:12px;
          letter-spacing:1.5px;
          color:var(--signal-yellow);
          margin-bottom:8px;
        }
        .slide-frame{
          flex:1;
          min-height:220px;
          background:#0a1120;
          border:1px solid #333d54;
          border-radius:8px;
          display:flex;
          align-items:center;
          justify-content:center;
          overflow:hidden;
          position:relative;
        }
        .slide-frame img{ max-width:100%; max-height:100%; object-fit:contain; position:relative; z-index:1; }
        .empty-slide{
          display:flex; flex-direction:column; align-items:center; gap:10px;
          color:#5a6070; text-align:center; padding:20px; z-index:1; position:relative;
        }
        .file-hint{ font-size:11px; color:#4a4f58; }
        .upload-btn{
          background:var(--signal-yellow);
          color:var(--navy-deep);
          border:none;
          padding:9px 16px;
          border-radius:6px;
          font-weight:700;
          font-size:13px;
          cursor:pointer;
          display:flex;align-items:center;gap:6px;
        }
        .slide-remove{
          position:absolute; top:8px; right:8px; z-index:8;
          background:rgba(10,17,32,.8);
          border:1px solid #333d54;
          color:#e0806b;
          border-radius:6px;
          padding:5px;
          cursor:pointer;
        }
        .annotate-toggle{
          position:absolute; top:8px; left:8px; z-index:8;
          background:rgba(10,17,32,.8);
          border:1px solid #333d54;
          color:var(--paper);
          border-radius:6px;
          padding:6px;
          cursor:pointer;
          display:flex; align-items:center; gap:5px;
          font-size:11px;
        }
        .annotate-toggle.active{ background:var(--signal-yellow); color:var(--navy-deep); border-color:var(--signal-yellow); }
        .pdf-overlay{
          position:absolute; inset:0; z-index:10;
          background:rgba(10,17,32,.85);
          display:flex; flex-direction:column; align-items:center; justify-content:center;
          gap:8px; color:var(--signal-yellow); font-size:13px;
        }
        .spin{ animation: spin 1s linear infinite; }
        @keyframes spin{ to{ transform:rotate(360deg); } }
        .pdf-error{ color:#e0806b; font-size:11px; margin-top:6px; }
        .nav-row{ display:flex;align-items:center;justify-content:space-between; margin-top:10px; gap:8px; }
        .nav-btn{
          background:var(--ink-navy); border:1px solid #333d54; color:var(--paper);
          padding:8px 12px; border-radius:6px; cursor:pointer;
          display:flex;align-items:center;gap:4px; font-size:12px;
        }
        .nav-btn:disabled{ opacity:.35; cursor:default; }
        .add-more-btn{
          font-size:11px; color:#9aa1b0; background:transparent;
          border:1px dashed #333d54; border-radius:6px; padding:8px 10px; cursor:pointer;
        }
        .thumb-strip{ display:flex; gap:6px; margin-top:10px; overflow-x:auto; padding-bottom:4px; }
        .thumb{ width:44px;height:32px; border-radius:4px; border:2px solid transparent; object-fit:cover; cursor:pointer; flex-shrink:0; opacity:.6; }
        .thumb.active{ border-color:var(--signal-yellow); opacity:1; }
        .cornell-pane{ flex:1; background:var(--paper); color:var(--navy-deep); display:flex; min-width:0; }
        .cue-col{ width:30%; min-width:130px; background:#eceee6; padding:10px 8px; border-right:3px solid var(--cornell-red); display:flex; flex-direction:column; }
        .notes-col{ flex:1; padding:10px 14px; min-width:0; display:flex; flex-direction:column; }
        .col-header{ display:flex; align-items:center; justify-content:space-between; margin-bottom:6px; }
        .col-label{
          font-family:'IBM Plex Mono',monospace; font-size:10px; letter-spacing:1.5px;
          color:var(--graphite); text-transform:uppercase;
        }
        .mode-toggle{
          background:transparent; border:1px solid #c7c9c0; border-radius:5px;
          padding:4px 6px; cursor:pointer; color:var(--graphite); display:flex; align-items:center;
        }
        .mode-toggle:hover{ border-color:var(--cornell-red); color:var(--cornell-red); }
        .cue-textarea, .notes-textarea{
          width:100%; flex:1; resize:none; border:none; background:transparent;
          font-family:'Zilla Slab', serif; color:var(--navy-deep); line-height:1.7;
        }
        .cue-textarea{ font-size:13.5px; }
        .notes-textarea{
          font-size:15px;
          background-image: repeating-linear-gradient(to bottom, transparent, transparent 26px, var(--paper-line) 27px);
        }
        .cue-textarea:focus, .notes-textarea:focus{ outline:none; }
        .cue-textarea::placeholder, .notes-textarea::placeholder{ color:#9a9d92; }

        /* drawing pad */
        .draw-pad-wrap{ display:flex; flex-direction:column; flex:1; min-height:0; }
        .draw-pad-wrap.overlay-mode{ position:absolute; inset:0; z-index:4; }
        .draw-toolbar{ display:flex; align-items:center; gap:4px; margin-bottom:6px; flex-wrap:wrap; }
        .draw-toolbar.floating{
          position:absolute; top:8px; left:44px; z-index:6; margin-bottom:0;
          background:rgba(15,23,40,.8); padding:5px 6px; border-radius:6px;
          box-shadow:0 4px 12px rgba(0,0,0,.35);
        }
        .draw-toolbar.floating .tool-btn{ background:#1c2740; border-color:#3a4560; color:#e8e9e3; }
        .draw-toolbar.floating .tool-sep{ background:#3a4560; }
        .tool-btn{
          width:24px;height:24px; border-radius:5px; border:1px solid #c7c9c0; background:#fff;
          display:flex; align-items:center; justify-content:center; cursor:pointer; color:var(--graphite);
          padding:0;
        }
        .tool-btn.active{ border-color:var(--signal-yellow); box-shadow:0 0 0 1px var(--signal-yellow) inset; }
        .tool-btn.text-btn{ font-size:10px; font-weight:700; font-family:'IBM Plex Mono',monospace; }
        .swatch{ width:12px;height:12px; border-radius:50%; display:block; }
        .marker-swatch{ border-radius:3px; }
        .rainbow-swatch{
          border-radius:50%;
          background: conic-gradient(red, orange, yellow, green, cyan, blue, magenta, red);
          border:1px solid rgba(0,0,0,.2);
        }
        .rainbow-label{ position:relative; overflow:hidden; }
        .hidden-color-input{
          position:absolute; inset:0; width:100%; height:100%;
          opacity:0; margin:0; padding:0; border:none; cursor:pointer;
        }
        .toolbar-collapse{ background:transparent; }
        .draw-toolbar.floating .toolbar-collapse{ background:#1c2740; }
        .custom-swatch-wrap{ position:relative; display:inline-block; }
        .swatch-remove{
          position:absolute; top:-5px; right:-5px; width:13px; height:13px;
          border-radius:50%; background:var(--cornell-red); color:#fff;
          font-size:9px; line-height:1; text-align:center; border:1px solid var(--navy-deep);
          cursor:pointer; padding:0; display:flex; align-items:center; justify-content:center;
        }
        .tool-sep{ width:1px; height:16px; background:#c7c9c0; margin:0 2px; }
        .draw-surface{
          flex:1; min-height:120px; position:relative; background:transparent; touch-action:none;
        }
        .draw-pad-wrap:not(.overlay-mode) .draw-surface{ cursor:crosshair; }
        .draw-placeholder{
          position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
          color:#a9ac9f; font-family:'Zilla Slab',serif; font-style:italic; font-size:13px; text-align:center; padding:10px; pointer-events:none;
        }

        .summary-bar{ background:var(--ink-navy); border-top:3px solid var(--cornell-red); padding:10px 16px; }
        .summary-toggle{ display:flex;align-items:center;justify-content:space-between; cursor:pointer; }
        .summary-toggle-label{ font-family:'Space Grotesk',sans-serif; font-weight:600; font-size:13px; color:var(--signal-yellow); display:flex;align-items:center;gap:8px; }
        .summary-body{ margin-top:10px; background:var(--paper); border-radius:6px; padding:12px; }
        .summary-textarea{
          width:100%; min-height:110px; border:none; background:transparent; color:var(--navy-deep);
          font-family:'Zilla Slab', serif; font-size:15px; line-height:1.7; resize:vertical;
        }
        .summary-textarea:focus{ outline:none; }
        .caret{ transition:transform .2s; display:inline-block; }
        .caret.open{ transform:rotate(90deg); }
      `}</style>

      <div className="header" style={{ position: "relative" }}>
        <input
          className="title-input"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={() => setLectureTitle(titleDraft || "untitled")}
          placeholder="講義名を入力"
        />
        <div className={`save-pill ${saveState === "saved" ? "saved" : ""}`}>
          {saveState === "saved" ? <Check size={12} /> : <Save size={12} />}
          {saveState === "saved" ? "保存済み" : "保存中…"}
        </div>
        <div className="header-spacer" />
        <button className="icon-btn" onClick={() => setShowLoadPanel((v) => !v)}>
          <FolderOpen size={14} /> 講義を開く
        </button>
        <button className="icon-btn" onClick={exportText}>
          <Download size={14} /> エクスポート
        </button>

        {showLoadPanel && (
          <div className="load-panel">
            {savedList.length === 0 && (
              <div className="load-item" style={{ cursor: "default", color: "#666" }}>
                保存された講義はありません
              </div>
            )}
            {savedList.map((k) => {
              const label = k.replace(STORAGE_PREFIX, "");
              return (
                <div className="load-item" key={k} onClick={() => loadLecture(label)}>
                  <span>{label}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="body">
        <div className="slide-pane">
          <div className="lap-readout">{lapLabel}</div>
          <div className="slide-frame">
            {slides.length === 0 ? (
              <div className="empty-slide">
                <ImageIcon size={28} strokeWidth={1.5} />
                <div style={{ fontSize: 13 }}>スライド画像 or PDFをアップロード</div>
                <button className="upload-btn" onClick={() => fileInputRef.current?.click()}>
                  <Upload size={14} /> ファイルを選択
                </button>
                <div className="file-hint">対応形式: JPG / PNG / PDF（複数ページ可）</div>
                {pdfError && <div className="pdf-error">{pdfError}</div>}
              </div>
            ) : (
              <>
                <img src={slides[current]?.src} alt={`slide-${current + 1}`} />
                <button
                  className={`annotate-toggle ${slideAnnotate ? "active" : ""}`}
                  onClick={() => setSlideAnnotate((v) => !v)}
                  title="資料にマーカー/書き込み"
                >
                  <Pencil size={13} />
                </button>
                <DrawingPad
                  strokes={currentData.slideStrokes}
                  onChange={(s) => updateCurrent("slideStrokes", s)}
                  overlay
                  interactive={slideAnnotate}
                  compact
                  customColors={customColors}
                  onAddColor={addCustomColor}
                  onRemoveColor={removeCustomColor}
                />
                <button className="slide-remove" onClick={() => removeSlide(current)} title="このスライドを削除">
                  <Trash2 size={13} />
                </button>
              </>
            )}
            {pdfLoading && (
              <div className="pdf-overlay">
                <Loader2 size={22} className="spin" />
                <span>PDFを変換中…</span>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,application/pdf"
            multiple
            style={{ display: "none" }}
            onChange={(e) => handleFiles(e.target.files)}
          />

          <div className="nav-row">
            <button className="nav-btn" onClick={() => goto(current - 1)} disabled={current <= 0}>
              <ChevronLeft size={14} /> 前へ
            </button>
            {slides.length > 0 && (
              <button className="add-more-btn" onClick={() => fileInputRef.current?.click()}>
                + 追加(画像/PDF)
              </button>
            )}
            <button className="nav-btn" onClick={() => goto(current + 1)} disabled={current >= slides.length - 1}>
              次へ <ChevronRight size={14} />
            </button>
          </div>

          {slides.length > 1 && (
            <div className="thumb-strip">
              {slides.map((s, i) => (
                <img key={s.id} src={s.src} className={`thumb ${i === current ? "active" : ""}`} onClick={() => goto(i)} alt={`thumb-${i + 1}`} />
              ))}
            </div>
          )}
        </div>

        <div className="cornell-pane">
          <div className="cue-col">
            <div className="col-header">
              <span className="col-label">Cue</span>
              <button className="mode-toggle" onClick={() => setCueMode((m) => (m === "draw" ? "type" : "draw"))} title="手書き/入力を切り替え">
                {cueMode === "draw" ? <Type size={12} /> : <Pencil size={12} />}
              </button>
            </div>
            {cueMode === "draw" ? (
              <DrawingPad
                strokes={currentData.cueStrokes}
                onChange={(s) => updateCurrent("cueStrokes", s)}
                compact
                placeholder="キーワード・問い"
                customColors={customColors}
                onAddColor={addCustomColor}
                onRemoveColor={removeCustomColor}
              />
            ) : (
              <textarea
                className="cue-textarea"
                value={currentData.cueText}
                onChange={(e) => updateCurrent("cueText", e.target.value)}
                placeholder="キーワード・問い・自分への質問"
              />
            )}
          </div>
          <div className="notes-col">
            <div className="col-header">
              <span className="col-label">Notes</span>
              <button className="mode-toggle" onClick={() => setNotesMode((m) => (m === "draw" ? "type" : "draw"))} title="手書き/入力を切り替え">
                {notesMode === "draw" ? <Type size={12} /> : <Pencil size={12} />}
              </button>
            </div>
            {notesMode === "draw" ? (
              <DrawingPad
                strokes={currentData.notesStrokes}
                onChange={(s) => updateCurrent("notesStrokes", s)}
                placeholder="スライドを見ながら書き込む"
                customColors={customColors}
                onAddColor={addCustomColor}
                onRemoveColor={removeCustomColor}
              />
            ) : (
              <textarea
                className="notes-textarea"
                value={currentData.notesText}
                onChange={(e) => updateCurrent("notesText", e.target.value)}
                placeholder="気づき・補足・矢印などを書き込む"
              />
            )}
          </div>
        </div>
      </div>

      <div className="summary-bar">
        <div className="summary-toggle" onClick={() => setSummaryOpen((v) => !v)}>
          <span className="summary-toggle-label">
            <span className={`caret ${summaryOpen ? "open" : ""}`}>▶</span>
            講義まとめ（Summary）
          </span>
          <span style={{ fontSize: 11, color: "#9aa1b0", fontFamily: "'IBM Plex Mono',monospace" }}>講義終了後にまとめて記入</span>
        </div>
        {summaryOpen && (
          <div className="summary-body">
            <textarea
              className="summary-textarea"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="この講義全体を1〜3文で要約する。翌日以降の復習の入り口になる欄。"
            />
          </div>
        )}
      </div>
    </div>
  );
}
