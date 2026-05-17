"use client";

import { useState, useCallback, useRef } from "react";
import { PDFDocument } from "pdf-lib";

type FileItem = {
  id: string;
  file: File;
  name: string;
  type: "pdf" | "image";
};

export default function Home() {
  const [files, setFiles] = useState<FileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = useCallback((incoming: FileList | null) => {
    if (!incoming) return;
    const items: FileItem[] = Array.from(incoming)
      .filter((f) => f.type === "application/pdf" || f.type.startsWith("image/"))
      .map((f) => ({
        id: crypto.randomUUID(),
        file: f,
        name: f.name,
        type: f.type === "application/pdf" ? "pdf" : "image",
      }));
    setFiles((prev) => [...prev, ...items]);
  }, []);

  const removeFile = (id: string) => setFiles((prev) => prev.filter((f) => f.id !== id));

  const moveFile = (id: string, direction: -1 | 1) => {
    setFiles((prev) => {
      const idx = prev.findIndex((f) => f.id === id);
      if (idx < 0) return prev;
      const next = idx + direction;
      if (next < 0 || next >= prev.length) return prev;
      const arr = [...prev];
      [arr[idx], arr[next]] = [arr[next], arr[idx]];
      return arr;
    });
  };

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      addFiles(e.dataTransfer.files);
    },
    [addFiles]
  );

  const mergePDF = async () => {
    if (files.length === 0) return;
    setLoading(true);
    try {
      const merged = await PDFDocument.create();

      for (const item of files) {
        const buf = await item.file.arrayBuffer();

        if (item.type === "pdf") {
          const src = await PDFDocument.load(buf);
          const pages = await merged.copyPages(src, src.getPageIndices());
          pages.forEach((p) => merged.addPage(p));
        } else {
          const mime = item.file.type;
          let img;
          if (mime === "image/png") {
            img = await merged.embedPng(buf);
          } else {
            img = await merged.embedJpg(buf);
          }
          const page = merged.addPage([img.width, img.height]);
          page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
        }
      }

      const bytes = await merged.save();
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "merged.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert("PDFの生成に失敗しました。ファイルを確認してください。");
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="max-w-2xl mx-auto px-4 py-12 w-full">
      <h1 className="text-2xl font-bold text-gray-800 mb-2">PDF Merger</h1>
      <p className="text-gray-500 text-sm mb-8">
        画像（PNG・JPEG）やPDFを複数アップロードして、1つのPDFにまとめてダウンロードできます。
      </p>

      {/* Drop zone */}
      <div
        className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors ${
          dragging ? "border-blue-400 bg-blue-50" : "border-gray-300 bg-white hover:border-blue-300"
        }`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <p className="text-gray-500 text-sm">
          クリックまたはドラッグ＆ドロップでファイルを追加
        </p>
        <p className="text-gray-400 text-xs mt-1">PNG / JPEG / PDF 対応</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,image/png,image/jpeg"
          className="hidden"
          onChange={(e) => addFiles(e.target.files)}
        />
      </div>

      {/* File list */}
      {files.length > 0 && (
        <ul className="mt-6 space-y-2">
          {files.map((item, idx) => (
            <li
              key={item.id}
              className="flex items-center gap-3 bg-white border border-gray-200 rounded-lg px-4 py-3"
            >
              <span className="text-lg">{item.type === "pdf" ? "📄" : "🖼️"}</span>
              <span className="flex-1 text-sm text-gray-700 truncate">{item.name}</span>
              <button
                onClick={() => moveFile(item.id, -1)}
                disabled={idx === 0}
                className="text-gray-400 hover:text-gray-600 disabled:opacity-20 text-xs px-1"
                title="上へ"
              >▲</button>
              <button
                onClick={() => moveFile(item.id, 1)}
                disabled={idx === files.length - 1}
                className="text-gray-400 hover:text-gray-600 disabled:opacity-20 text-xs px-1"
                title="下へ"
              >▼</button>
              <button
                onClick={() => removeFile(item.id)}
                className="text-red-400 hover:text-red-600 text-xs px-1"
                title="削除"
              >✕</button>
            </li>
          ))}
        </ul>
      )}

      {/* Actions */}
      <div className="mt-6 flex gap-3">
        <button
          onClick={mergePDF}
          disabled={files.length === 0 || loading}
          className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 text-white font-medium py-3 rounded-xl transition-colors"
        >
          {loading ? "生成中..." : `PDFを作成してダウンロード（${files.length}件）`}
        </button>
        {files.length > 0 && (
          <button
            onClick={() => setFiles([])}
            className="px-4 py-3 border border-gray-300 text-gray-600 hover:bg-gray-100 rounded-xl transition-colors text-sm"
          >
            クリア
          </button>
        )}
      </div>
    </main>
  );
}
