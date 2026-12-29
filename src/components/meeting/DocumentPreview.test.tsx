// src/components/meeting/DocumentPreview.test.tsx
//
// PDF วาดเองทีละหน้าด้วย pdf.js เพราะ iframe บนมือถือเห็นแค่หน้าแรก (iOS) หรือได้ปุ่ม "เปิด" แทนเอกสาร (Android)
// ใช้ pdf.js ตัวจริงอ่านไฟล์จริงในเทสต์ — ชื่อ error ที่เราแยกข้อความตามนั้นมาจากไลบรารี ไม่ใช่จาก mock
"use client";

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MeetingFile } from "@/data";
import { DocumentContent, DocumentLightbox } from "./DocumentPreview";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** PDF เล็กที่สุดที่ pdf.js เปิดได้ — ไม่มี xref ก็ซ่อมเองได้ */
function pdf(pages: number, trailerExtra = "") {
  const ids = Array.from({ length: pages }, (_, i) => i + 3);
  return [
    "%PDF-1.4",
    "1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj",
    `2 0 obj <</Type/Pages/Count ${pages}/Kids[${ids.map((i) => `${i} 0 R`).join(" ")}]>> endobj`,
    ...ids.map((i) => `${i} 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>> endobj`),
    `trailer <</Root 1 0 R${trailerExtra}>>`,
    "%%EOF",
  ].join("\n");
}
const LOCKED = `/ID[<00><00>]/Encrypt<</Filter/Standard/V 1/R 2/P -4/O<${"11".repeat(32)}>/U<${"22".repeat(32)}>>>`;

const served = vi.hoisted(() => ({ bytes: "" }));
vi.mock("@/services/fileStorage", () => ({
  getFileObjectUrl: (key: string) => (key === "slow" ? new Promise(() => {}) : Promise.resolve("blob:test")),
}));
// jsdom เปิด blob URL กับ worker ไม่ได้ — ป้อนไบต์ให้ pdf.js ตรง ๆ ที่เหลือเป็นของจริง
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("pdfjs-dist/legacy/build/pdf.mjs")>();
  return {
    GlobalWorkerOptions: {},
    getDocument: () => actual.getDocument({ data: new TextEncoder().encode(served.bytes), verbosity: 0 }),
  };
});

const file = (name: string, mimeType: string) =>
  ({ id: "F-1", name, description: "", storageKey: "k", mimeType, uploadedBy: "ทดสอบ" }) as unknown as MeetingFile;
const PDF = file("วาระ.pdf", "application/pdf");

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const show = (f: MeetingFile) => act(async () => root.render(<DocumentContent file={f} />));
// act แยกทุกรอบ — ภายใน act เดียวกัน React ยังไม่วาดผลลง DOM ให้ตรวจ
async function until(check: () => void) {
  for (let i = 0; ; i++) {
    await act(() => new Promise((r) => setTimeout(r, 20)));
    try { return check(); } catch (e) { if (i > 200) throw e; }
  }
}

describe("DocumentContent เลือกตัวแสดงตามชนิดไฟล์", () => {
  it("PDF มีที่ให้ครบทุกหน้า และไม่พึ่งตัวอ่านของเบราว์เซอร์", async () => {
    served.bytes = pdf(3);
    await show(PDF);
    await until(() => expect(host.querySelectorAll("canvas")).toHaveLength(3));
    expect(host.querySelector("iframe")).toBeNull();
  });

  it("host เปลี่ยนไปแชร์ไฟล์อื่น — ไม่ค้างแสดงไฟล์เดิมระหว่างรอไฟล์ใหม่", async () => {
    await show(file("แผนผัง.png", "image/png"));
    expect(host.querySelector("img")).not.toBeNull();
    await show({ ...file("อาคาร.png", "image/png"), storageKey: "slow" });
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain("กำลังโหลดไฟล์");
  });

  it("รูปใช้ img", async () => {
    await show(file("แผนผัง.png", "image/png"));
    expect(host.querySelector("img")).not.toBeNull();
    expect(host.querySelector("canvas")).toBeNull();
  });

  it("ชนิดที่ดูในเว็บไม่ได้บอกให้ขอ PDF", async () => {
    await show(file("งบ.xlsx", "application/vnd.ms-excel"));
    expect(host.textContent).toContain("ไม่รองรับการดูในเว็บ");
  });
});

describe("PDF ที่เปิดไม่ได้", () => {
  it("ติดรหัสผ่าน — บอกว่าติดรหัสผ่าน", async () => {
    served.bytes = pdf(1, LOCKED);
    await show(PDF);
    await until(() => expect(host.textContent).toContain("ตั้งรหัสผ่าน"));
  });

  it("ไฟล์เสีย — บอกว่าไฟล์เสีย", async () => {
    served.bytes = "ไม่ใช่ PDF";
    await show(PDF);
    await until(() => expect(host.textContent).toContain("เสียหาย"));
  });
});

describe("DocumentLightbox", () => {
  it("สลับไปหน้าต่างอื่นแล้วซ่อนเนื้อหา กลับมาแล้วแสดงต่อ", async () => {
    served.bytes = pdf(1);
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    await act(async () => root.render(<DocumentLightbox file={PDF} onClose={() => {}} />));
    hasFocus.mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event("blur")));
    expect(host.textContent).toContain("เนื้อหาถูกซ่อน");
    hasFocus.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(host.textContent).not.toContain("เนื้อหาถูกซ่อน");
  });
});
