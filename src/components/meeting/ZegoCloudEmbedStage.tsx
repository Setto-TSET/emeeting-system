"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ToolbarButton } from "@/components/meeting/RoomToolbar";
import type { Meeting } from "@/data";
import type { EmbeddedSession, VideoTile } from "@/services/video/types";

type Props = {
  meeting: Meeting;
  isHost: boolean;
  onLeave: () => void;
  credential?: { token: string; providerRoomId: string; appId: number; serverUrl: string } | null;
  /** เหตุผลที่ยังเข้าห้องจริงไม่ได้ — แสดงให้ผู้ใช้เห็นแทนการเงียบ */
  credentialError?: string | null;
  /** user ID ในระบบ — ใช้เป็น userID ของ ZegoCloud SDK */
  userId: string;
  /** ชื่อที่จะขึ้นในห้อง — ต้องเป็นชื่อผู้ใช้ที่ล็อกอินอยู่จริง */
  displayName: string;
  /** ย่อเหลือแถบเดียว ให้ที่กับเอกสารที่กำลังแชร์ — ห้ามถอดเวทีออกแทน เพราะ unmount คือออกจากห้อง */
  compact?: boolean;
  /** ขยายคนที่กำลังพูด คนอื่นเป็นแถวเล็กด้านบน — ไม่ระบุ = เห็นทุกคนเท่ากัน (แกลเลอรี) */
  speakerView?: boolean;
  /** user ID ของคนที่ยกมืออยู่ — แสดงมือบนช่องภาพของคนนั้น */
  raisedUserIds?: string[];
  /** ช่องบนแถบปุ่มของหน้าห้อง ที่ให้วาดปุ่มไมค์/กล้องลงไป — สถานะจริงอยู่กับ engine ในเวทีนี้ */
  controlsSlot: HTMLElement | null;
};

/** ระดับเสียงที่ถือว่า "กำลังพูด" — ตามคู่มือ Zego คนพูดปกติจะเกิน 10 */
const SPEAKING_THRESHOLD = 10;

/** จำนวนคอลัมน์ที่ทำให้ภาพ 16:9 ใหญ่ที่สุด ในเวทีที่มีสัดส่วนกว้าง/สูงเท่ากับ aspect */
export function bestColumns(count: number, aspect: number): number {
  let best = 1;
  let bestWidth = 0;
  for (let cols = 1; cols <= count; cols++) {
    const width = Math.min(aspect / cols, 16 / 9 / Math.ceil(count / cols));
    if (width > bestWidth) {
      best = cols;
      bestWidth = width;
    }
  }
  return best;
}

/** คนที่ได้ภาพใหญ่ในมุมมองผู้พูด — คนเดิมอยู่ต่อจนกว่าจะเงียบ ภาพจะได้ไม่สลับไปมาเวลาพูดแทรกกัน */
export function pickSpeaker(
  current: string | null,
  tiles: Pick<VideoTile, "id" | "isLocal">[],
  levels: Record<string, number>
): string | null {
  const others = tiles.filter((t) => !t.isLocal);
  const speaking = others
    .filter((t) => (levels[t.id] ?? 0) > SPEAKING_THRESHOLD)
    .sort((a, b) => levels[b.id] - levels[a.id]);
  const stillHere = others.find((t) => t.id === current);
  if (stillHere && (speaking.length === 0 || speaking.includes(stillHere))) return stillHere.id;
  return (speaking[0] ?? others[0] ?? tiles[0])?.id ?? null;
}

export function ZegoCloudEmbedStage({
  meeting,
  isHost,
  onLeave,
  credential,
  credentialError,
  userId,
  displayName,
  compact = false,
  speakerView = false,
  raisedUserIds = [],
  controlsSlot,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<EmbeddedSession | null>(null);

  const [tiles, setTiles] = useState<VideoTile[]>([]);
  const [soundLevels, setSoundLevels] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [speakerId, setSpeakerId] = useState<string | null>(null);
  const [stageAspect, setStageAspect] = useState(16 / 9);

  // วัดขอบนอก (offset*) ไม่ใช่พื้นที่เนื้อหา — แถบเลื่อนที่โผล่มาจะได้ไม่ทำให้จำนวนคอลัมน์สลับไปมา
  const measureStage = useCallback((el: HTMLDivElement) => {
    const observer = new ResizeObserver(() => {
      if (el.offsetHeight > 0) setStageAspect(el.offsetWidth / el.offsetHeight);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // ── เข้าห้องจริงเมื่อมี credential ──
  useEffect(() => {
    if (!credential || !containerRef.current) return;

    let cancelled = false;
    setConnecting(true);
    setError(null);

    import("@/services/video/zego").then(({ zegoEngine }) => {
      zegoEngine
        .mount(containerRef.current!, {
          meetingId: meeting.id,
          roomKey: credential.providerRoomId,
          displayName,
          isHost,
          userId,
          credential,
        })
        .then((session) => {
          if (cancelled) {
            session.dispose();
            return;
          }
          sessionRef.current = session;
          setConnecting(false);
          session.onTiles?.(setTiles);
          session.onSoundLevels?.(setSoundLevels);
          session.onError?.((message) => setError(message));
          session.onLeft(() => onLeave());
        });
    });

    return () => {
      cancelled = true;
      sessionRef.current?.dispose();
      sessionRef.current = null;
      setTiles([]);
      setSoundLevels({});
    };
    // ผูกกับห้อง/ตัวตนเท่านั้น — onLeave เปลี่ยน identity ทุก render ถ้าใส่จะ remount ไม่จบ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [credential, meeting.id, userId, displayName, isHost]);

  // สถานะปุ่มอ่านจากช่องของเราเองที่ engine ส่งมา ไม่เก็บ state ซ้ำ — ไม่มีช่อง = ไม่มีเสียง/ภาพส่งออก
  const localTile = tiles.find((t) => t.isLocal);
  const micOn = localTile?.micOn ?? false;
  const cameraOn = localTile?.cameraOn ?? false;

  const toggleMic = () => sessionRef.current?.setMicEnabled?.(!micOn);
  const toggleCamera = () => sessionRef.current?.setCameraEnabled?.(!cameraOn);

  const live = Boolean(credential) && tiles.length > 0;
  const statusLabel = connecting ? "กำลังเชื่อมต่อ…" : credential ? "เชื่อมต่อแล้ว" : "เชื่อมต่อไม่สำเร็จ";

  // ปรับระหว่าง render แทนใน effect (แบบเดียวกับ SubtitleBar) — ใส่ค่าเดิมกลับเข้าไปได้ค่าเดิม จึงไม่วน
  const nextSpeaker = pickSpeaker(speakerId, tiles, soundLevels);
  if (nextSpeaker !== speakerId) setSpeakerId(nextSpeaker);
  const mainId = speakerView && !compact && tiles.length > 1 ? nextSpeaker : null;

  return (
    <div className={`scheme-dark overflow-hidden flex flex-col ${compact ? "shrink-0" : "flex-1 min-h-32"}`}>
      {/* จุดยึดของ engine — ตัว engine ไม่วาดอะไรลงไป แต่ต้องมี element จริงให้ mount */}
      <div ref={containerRef} className="hidden" aria-hidden />

      {/* แถบแจ้งปัญหา — ไม่มี credential หรือ engine พัง */}
      {(error || (!credential && credentialError)) && (
        <div role="alert" className={`w-full px-4 py-2 rounded-lg bg-warning/25 text-caption text-white flex items-start gap-2 shrink-0 ${compact ? "phone:landscape:hidden" : ""}`}>
          <span className="material-symbols-outlined text-sm mt-px" aria-hidden="true">warning</span>
          <span className={compact ? "line-clamp-1" : ""}>{error ?? credentialError}</span>
        </div>
      )}

      {/* ช่องวิดีโอจริง */}
      <div ref={measureStage} className={compact ? "min-w-0" : `relative flex-1 min-h-0 ${mainId ? "overflow-hidden" : "overflow-y-auto"}`}>
        {compact && !live ? (
          <p className="px-2 text-caption text-white/60 truncate">{statusLabel}</p>
        ) : !credential ? (
          <div className="h-full flex flex-col items-center justify-center text-white/50 text-sm text-center px-6">
            <span className="material-symbols-outlined text-4xl mb-2">videocam_off</span>
            <p>ยังเข้าห้องประชุมจริงไม่ได้</p>
            <p className="text-caption mt-1 text-white/40">
              {credentialError ?? "กำลังขอสิทธิ์เข้าห้องจากเซิร์ฟเวอร์…"}
            </p>
          </div>
        ) : tiles.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-white/50 text-sm">
            <span className="material-symbols-outlined text-4xl mb-2 animate-pulse">sensors</span>
            <p>{connecting ? "กำลังเข้าห้องประชุม…" : "รอผู้เข้าร่วมประชุมคนแรก…"}</p>
          </div>
        ) : (
          // ทุกแบบใช้กล่องเดียวกัน เปลี่ยนแค่ class — ย้ายช่องไปอยู่กล่องอื่นแล้ว <video> จะถูกสร้างใหม่และภาพกระตุก
          <div
            className={
              compact || mainId
                ? `flex gap-1.5 overflow-x-auto [justify-content:safe_center] ${mainId ? "[scrollbar-width:none]" : "[scrollbar-width:thin]"}`
                : "h-full grid gap-1.5 phone:gap-1 auto-rows-[minmax(4rem,1fr)]"
            }
            style={compact || mainId ? undefined : { gridTemplateColumns: `repeat(${bestColumns(tiles.length, stageAspect)}, minmax(0, 1fr))` }}
          >
            {tiles.map((tile) => (
              <TileView
                key={tile.id}
                tile={tile}
                speaking={(soundLevels[tile.id] ?? 0) > SPEAKING_THRESHOLD}
                handRaised={raisedUserIds.includes(tile.userId)}
                size={tile.id === mainId ? "main" : compact || mainId ? "small" : "grid"}
              />
            ))}
          </div>
        )}
      </div>

      {controlsSlot &&
        createPortal(
          <>
            <ToolbarButton
              icon={micOn ? "mic" : "mic_off"}
              label={micOn ? "ปิดไมค์" : "เปิดไมค์"}
              danger={!micOn}
              onClick={toggleMic}
            />
            <ToolbarButton
              icon={cameraOn ? "videocam" : "videocam_off"}
              label={cameraOn ? "ปิดกล้อง" : "เปิดกล้อง"}
              danger={!cameraOn}
              onClick={toggleCamera}
            />
          </>,
          controlsSlot
        )}
    </div>
  );
}

const TILE_SIZE = {
  grid: "",
  small: "shrink-0 h-20 w-36 2xl:h-28 2xl:w-48 phone:h-11 phone:w-16",
  // ลอยอยู่ใต้แถวช่องเล็ก — top ต้องเท่ากับความสูงของ small บวกช่องไฟ
  main: "absolute! inset-x-0 bottom-0 top-[5.375rem] 2xl:top-[7.375rem] phone:top-12",
};

/** หนึ่งช่องวิดีโอ — ผูก MediaStream เข้ากับ <video> ผ่าน ref ไม่ใช่ attribute */
function TileView({
  tile,
  speaking,
  handRaised,
  size,
}: {
  tile: VideoTile;
  speaking: boolean;
  handRaised: boolean;
  size: keyof typeof TILE_SIZE;
}) {
  const small = size === "small";
  const attachStream = useCallback(
    (el: HTMLVideoElement | null) => {
      if (el && el.srcObject !== tile.stream) el.srcObject = tile.stream;
    },
    [tile.stream]
  );

  return (
    <div
      title={tile.userName}
      data-main-tile={size === "main" ? "" : undefined}
      className={`relative rounded-lg overflow-hidden bg-stage-raised ${TILE_SIZE[size]}`}
    >
      <video
        ref={attachStream}
        autoPlay
        playsInline
        // เสียงตัวเองต้องปิด ไม่งั้นหอน — เสียงคนอื่นต้องเปิด ไม่งั้นประชุมแล้วไม่ได้ยิน
        muted={tile.isLocal}
        className={`w-full h-full object-cover ${tile.isLocal ? "scale-x-[-1]" : ""} ${
          tile.cameraOn ? "" : "invisible"
        }`}
      />

      {/* ปิดกล้องอยู่ เห็นชื่อแทนภาพ — ช่องเล็กบนมือถือใส่ชื่อไม่พอ ใช้ตัวอักษรแรก */}
      {!tile.cameraOn && (
        <div className={`absolute inset-0 flex items-center justify-center px-3 text-center font-semibold ${small ? "text-sm" : "text-2xl phone:text-base"}`}>
          <span className={`line-clamp-2 ${small ? "phone:hidden" : ""}`}>{tile.userName}</span>
          {small && <span className="hidden phone:inline">{(tile.userName.split(" ")[1] ?? tile.userName).charAt(0)}</span>}
        </div>
      )}

      <div className={`absolute bottom-1 left-1 max-w-[calc(100%-0.5rem)] flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-caption ${small ? "phone:hidden" : ""}`}>
        {!tile.micOn && (
          <span className="material-symbols-outlined text-sm! text-stage-off" role="img" aria-label="ปิดไมค์อยู่">mic_off</span>
        )}
        <span className="truncate">
          {tile.userName}
          {tile.isLocal && " (คุณ)"}
        </span>
      </div>

      {handRaised && (
        <span
          role="img"
          aria-label="ยกมืออยู่"
          className={`material-symbols-outlined fill absolute top-1 left-1 rounded bg-black/60 p-1 text-stage-hand ${small ? "phone:p-0 phone:text-base!" : ""}`}
        >
          back_hand
        </span>
      )}

      {/* กรอบคนพูดทับบนภาพ ไม่ใช่ border ของช่อง — ภาพจะได้ไม่ขยับขนาดตอนกรอบขึ้น */}
      {speaking && tile.micOn && <div aria-hidden className="absolute inset-0 rounded-lg ring-3 ring-inset ring-stage-speaking" />}
    </div>
  );
}
