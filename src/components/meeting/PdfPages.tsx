"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

// ==========================================
// PDF หลายหน้าเลื่อนลงอ่านต่อกัน — วาดเองลง canvas ด้วย pdf.js ทุกเครื่อง
// iframe ใช้บนมือถือไม่ได้: iOS เห็นแค่หน้าแรก ส่วน Android ได้ปุ่ม "เปิด" ซึ่งพาไฟล์ออกนอกระบบที่ให้อ่านอย่างเดียว
// ใช้ชุด legacy ของ pdf.js และล็อกรุ่น 5.5.207 ไว้ใน package.json เพื่อให้มือถือเก่าเปิดได้:
//   - 6.x เรียก Promise.withResolvers โดยไม่มีตัวเติมให้ iPhone ที่ต่ำกว่า iOS 17.4 จึงเปิดไม่ได้เลย
//   - 5.6 ถึงก่อน 6.2.108 มีช่องโหว่ GHSA-hq66-cqwq-w95j
// ==========================================

// ไฟล์ประกอบที่ pdf.js ขอตามชื่อ: ตัวถอดภาพสแกน (JBIG2/JPEG 2000) กับฟอนต์สัญลักษณ์ที่ PDF มักไม่ฝังมาให้
// อ้างผ่าน bundler เพื่อให้รุ่นตรงกับไลบรารีเสมอ ไม่ต้องคัดลอกไว้ใน public/
const ASSETS: Record<string, URL> = {
  "jbig2.wasm": new URL("pdfjs-dist/wasm/jbig2.wasm", import.meta.url),
  "openjpeg.wasm": new URL("pdfjs-dist/wasm/openjpeg.wasm", import.meta.url),
  "FoxitSymbol.pfb": new URL("pdfjs-dist/standard_fonts/FoxitSymbol.pfb", import.meta.url),
  "FoxitDingbats.pfb": new URL("pdfjs-dist/standard_fonts/FoxitDingbats.pfb", import.meta.url),
};

class BundledAssets {
  async fetch({ filename }: { filename: string }) {
    const res = ASSETS[filename] && (await fetch(ASSETS[filename]));
    if (!res?.ok) throw new Error(`pdf.js asset unavailable: ${filename}`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

// ponytail: วาดกว้างคงที่ ไม่ตามขนาดจอ — คมพอทั้งหมุนจอและซูมสองนิ้วโดยไม่ต้องวาดใหม่ ถ้าจอใหญ่แล้วไม่คมค่อยเพิ่ม
const RENDER_WIDTH = 1600;
// iOS ไม่วาด canvas ที่เกิน 16.7 ล้านพิกเซล (ได้หน้าขาว)
const MAX_PIXELS = 16_000_000;

function errorText(e: unknown): string {
  const name = e instanceof Error ? e.name : "";
  if (name === "PasswordException") return "เอกสารนี้ตั้งรหัสผ่านไว้ จึงเปิดในเว็บไม่ได้ — ขอไฟล์ที่ไม่ติดรหัสผ่านจากผู้จัดการประชุม";
  if (name === "InvalidPDFException") return "ไฟล์ PDF นี้เสียหาย เปิดอ่านไม่ได้ — ขอไฟล์ใหม่จากผู้จัดการประชุม";
  return "เปิดเอกสารไม่สำเร็จ — ปิดแล้วลองเปิดใหม่อีกครั้ง";
}

export function PdfPages({ url, name }: { url: string; name: string }) {
  // ratio = กว้าง/สูงของหน้าแรก ใช้จองที่ให้หน้าอื่นไปก่อน จะได้ไม่ต้องเปิดทุกหน้าเพื่อถามขนาด
  const [pdf, setPdf] = useState<{ doc: PDFDocumentProxy; ratio: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let close: (() => void) | undefined;
    (async () => {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      if (cancelled) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).href;
      const task = pdfjs.getDocument({ url, WasmFactory: BundledAssets, StandardFontDataFactory: BundledAssets });
      close = () => void task.destroy();
      const doc = await task.promise;
      const { width, height } = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (!cancelled) setPdf({ doc, ratio: width / height });
    })().catch((e) => {
      if (!cancelled) setError(errorText(e));
    });
    return () => {
      cancelled = true;
      close?.();
    };
  }, [url]);

  if (error) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 p-8">
        <span className="material-symbols-outlined text-5xl text-muted-foreground" aria-hidden="true">error</span>
        <p className="text-sm font-medium max-w-sm">{error}</p>
      </div>
    );
  }
  if (!pdf) {
    return (
      <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">
        <span className="material-symbols-outlined animate-spin mr-2">progress_activity</span>
        กำลังเปิดเอกสาร...
      </div>
    );
  }
  return (
    // tabIndex ให้เลื่อนด้วยคีย์บอร์ดได้
    <div className="flex-1 min-h-0 overflow-auto rounded-lg space-y-2" tabIndex={0} role="region" aria-label={name}>
      {Array.from({ length: pdf.doc.numPages }, (_, i) => (
        <PdfPage key={i} doc={pdf.doc} pageNumber={i + 1} firstRatio={pdf.ratio} />
      ))}
    </div>
  );
}

/** วาดเมื่อเลื่อนเข้าใกล้ และคืนหน่วยความจำเมื่อเลื่อนพ้น — iOS จำกัด canvas รวมทั้งหน้า เอกสารยาวจะวาดค้างไว้ทุกหน้าไม่ได้ */
function PdfPage({ doc, pageNumber, firstRatio }: { doc: PDFDocumentProxy; pageNumber: number; firstRatio: number }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(firstRatio);
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const box = boxRef.current!;
    // root ต้องเป็นกล่องที่เลื่อน ไม่งั้น rootMargin ไม่มีผล
    const io = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), {
      root: box.parentElement,
      rootMargin: "100% 0px",
    });
    io.observe(box);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    const canvas = canvasRef.current!;
    let cancelled = false;
    let task: RenderTask | undefined;
    (async () => {
      const page = await doc.getPage(pageNumber);
      if (cancelled) return;
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(RENDER_WIDTH / width, Math.sqrt(MAX_PIXELS / (width * height))) });
      setRatio(width / height);
      setFailed(false);
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      task = page.render({ canvas, viewport });
      await task.promise;
      // canvas เป็นภาพล้วน — ใส่ข้อความไว้ข้างในให้โปรแกรมอ่านหน้าจอ
      const { items } = await page.getTextContent();
      if (!cancelled) setText(items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join(""));
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      task?.cancel();
      canvas.width = canvas.height = 0;
    };
  }, [near, doc, pageNumber]);

  return (
    <div ref={boxRef} className="relative w-full bg-white" style={{ aspectRatio: ratio }}>
      <canvas ref={canvasRef} className="block w-full h-full" aria-label={`หน้า ${pageNumber} จาก ${doc.numPages}`}>
        {text}
      </canvas>
      {failed && (
        <p className="absolute inset-0 flex items-center justify-center text-sm text-destructive">
          แสดงหน้า {pageNumber} ไม่สำเร็จ
        </p>
      )}
    </div>
  );
}
