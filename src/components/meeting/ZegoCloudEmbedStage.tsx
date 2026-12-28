"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
};

/** ระดับเสียงที่ถือว่า "กำลังพูด" — ตามคู่มือ Zego คนพูดปกติจะเกิน 10 */
const SPEAKING_THRESHOLD = 10;

export function ZegoCloudEmbedStage({
  meeting,
  isHost,
  onLeave,
  credential,
  credentialError,
  userId,
  displayName,
  compact = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<EmbeddedSession | null>(null);

  const [tiles, setTiles] = useState<VideoTile[]>([]);
  const [soundLevels, setSoundLevels] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const ss = String(elapsedSec % 60).padStart(2, "0");

  const handleLeave = () => {
    sessionRef.current?.dispose();
    sessionRef.current = null;
    onLeave();
  };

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

  // พื้นที่หลักมีที่เดียว — เริ่มแชร์เอกสารเมื่อไร จอที่เราแชร์อยู่หยุดเมื่อนั้น
  useEffect(() => {
    if (compact) sessionRef.current?.setScreenShareEnabled?.(false);
  }, [compact]);

  // สถานะปุ่มอ่านจากช่องของเราเองที่ engine ส่งมา ไม่เก็บ state ซ้ำ — ไม่มีช่อง = ไม่มีเสียง/ภาพส่งออก
  const localTile = tiles.find((t) => t.isLocal && !t.isScreen);
  const micOn = localTile?.micOn ?? false;
  const cameraOn = localTile?.cameraOn ?? false;
  const sharingScreen = tiles.some((t) => t.isLocal && t.isScreen);
  // มือถือไม่มี getDisplayMedia จึงดูได้อย่างเดียว
  const canShareScreen = isHost && !compact && "getDisplayMedia" in (navigator.mediaDevices ?? {});

  // จอที่คนอื่นแชร์ได้พื้นที่หลัก ที่เหลือย่อเป็นแถบข้าง — จอของเราเองเป็นช่องธรรมดา ขยายแล้วจะเห็นภาพซ้อนไม่รู้จบ
  const mainScreen = compact ? undefined : tiles.filter((t) => t.isScreen && !t.isLocal).at(-1);
  const smallTiles = compact || Boolean(mainScreen);

  const toggleMic = () => sessionRef.current?.setMicEnabled?.(!micOn);
  const toggleCamera = () => sessionRef.current?.setCameraEnabled?.(!cameraOn);
  const toggleScreen = () => sessionRef.current?.setScreenShareEnabled?.(!sharingScreen);

  const live = Boolean(credential) && tiles.length > 0;
  const statusLabel = connecting ? "กำลังเชื่อมต่อ…" : live ? `ในห้อง ${tiles.filter((t) => !t.isScreen).length} คน` : credential ? "เชื่อมต่อแล้ว" : "เชื่อมต่อไม่สำเร็จ";

  return (
    <div
      className={`rounded-2xl overflow-hidden border border-border bg-stage text-white flex shadow-xl relative ${
        compact ? "shrink-0 flex-wrap items-center" : "flex-1 min-h-48 flex-col"
      }`}
    >
      {/* จุดยึดของ engine — ตัว engine ไม่วาดอะไรลงไป แต่ต้องมี element จริงให้ mount */}
      <div ref={containerRef} className="hidden" aria-hidden />

      {/* Header แบรนด์ ZegoCloud */}
      <div className={`${compact ? "hidden" : "flex"} h-11 phone:h-9 phone:landscape:hidden px-4 items-center justify-between border-b border-white/10 bg-brand-zego/10 shrink-0`}>
        <div className="flex items-center gap-2">
          <div className="h-6 w-6 rounded-full bg-brand-zego flex items-center justify-center">
            <span className="material-symbols-outlined text-white text-base">videocam</span>
          </div>
          <span className="text-sm font-semibold">ZegoCloud Video</span>
          <Badge
            className={
              credential
                ? "bg-white/10 text-white/80 border-white/20 text-tiny"
                : "bg-destructive/20 text-destructive/70 border-destructive/60 text-tiny"
            }
          >
            {statusLabel}
          </Badge>
        </div>
        <div className="flex items-center gap-3 text-caption text-white/70">
          <span className="phone:hidden">ห้อง: {meeting.conferenceRoomKey?.slice(0, 20) ?? meeting.id}</span>
          <span>{mm}:{ss}</span>
        </div>
      </div>

      {/* แถบแจ้งปัญหา — ไม่มี credential หรือ engine พัง */}
      {(error || (!credential && credentialError)) && (
        <div role="alert" className={`w-full px-4 py-2 bg-warning/15 border-b border-warning/30 text-caption text-white/90 flex items-start gap-2 shrink-0 ${compact ? "phone:landscape:hidden" : ""}`}>
          <span className="material-symbols-outlined text-sm mt-px" aria-hidden="true">warning</span>
          <span className={compact ? "line-clamp-1" : ""}>{error ?? credentialError}</span>
        </div>
      )}

      {/* ช่องวิดีโอจริง */}
      <div className={compact ? "flex-1 min-w-0 p-1.5 overflow-x-auto" : "flex-1 p-3 phone:p-0.5 min-h-0 overflow-y-auto"}>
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
          <div className={mainScreen ? "h-full flex gap-1.5" : ""}>
            {mainScreen && <TileView tile={mainScreen} speaking={false} compact={false} />}
            <div
              className={
                compact
                  ? "flex gap-1.5"
                  : mainScreen
                  ? "flex flex-col gap-1.5 shrink-0 overflow-y-auto"
                  : "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 auto-rows-[minmax(150px,1fr)]"
              }
            >
              {tiles.filter((t) => t !== mainScreen).map((tile) => (
                <TileView
                  key={tile.id}
                  tile={tile}
                  speaking={(soundLevels[tile.id] ?? 0) > SPEAKING_THRESHOLD}
                  compact={smallTiles}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* แถบควบคุม */}
      <div className={`h-16 phone:h-14 flex items-center justify-center shrink-0 ${compact ? "gap-2 px-2" : "gap-3 px-4 border-t border-white/10 bg-stage-surface"}`}>
        <ControlButton
          icon={micOn ? "mic" : "mic_off"}
          active={micOn}
          danger={!micOn}
          onClick={toggleMic}
          title={micOn ? "ปิดไมค์" : "เปิดไมค์"}
        />
        <ControlButton
          icon={cameraOn ? "videocam" : "videocam_off"}
          active={cameraOn}
          danger={!cameraOn}
          onClick={toggleCamera}
          title={cameraOn ? "ปิดกล้อง" : "เปิดกล้อง"}
        />
        {canShareScreen && (
          <ControlButton
            icon="screen_share"
            active
            // ไม่ใช้สีแดง/ไอคอนขีดทับ เพราะปุ่มข้าง ๆ ใช้แปลว่า "ปิดอยู่"
            highlight={sharingScreen}
            onClick={toggleScreen}
            title={sharingScreen ? "หยุดแชร์หน้าจอ" : "แชร์หน้าจอ"}
          />
        )}
        {/* แบบย่อไม่ต้องมีปุ่มออก — แถบบนสุดของหน้ามีอยู่แล้ว */}
        {!compact && (
          <>
            <div className="w-4" />
            <Button
              onClick={handleLeave}
              className="h-10 px-4 bg-destructive hover:bg-destructive text-white font-semibold"
            >
              <span className="material-symbols-outlined text-lg mr-1.5">call_end</span>
              ออกจากห้อง
            </Button>
          </>
        )}
      </div>

      {isHost && !compact && (
        <div className="phone:hidden px-4 py-2 border-t border-white/10 bg-brand-zego/5 text-caption text-white/60">
          คุณเป็นผู้ควบคุมห้อง — ปิดประชุมได้จากปุ่ม “จบการประชุมเลย” ด้านบน
        </div>
      )}
    </div>
  );
}

/** หนึ่งช่องวิดีโอ — ผูก MediaStream เข้ากับ <video> ผ่าน ref ไม่ใช่ attribute */
function TileView({ tile, speaking, compact }: { tile: VideoTile; speaking: boolean; compact: boolean }) {
  const attachStream = useCallback(
    (el: HTMLVideoElement | null) => {
      if (el && el.srcObject !== tile.stream) el.srcObject = tile.stream;
    },
    [tile.stream]
  );

  const label = tile.isScreen
    ? tile.isLocal ? "หน้าจอของคุณ" : `หน้าจอของ ${tile.userName}`
    : tile.userName;

  return (
    <div
      title={label}
      className={`relative rounded-xl overflow-hidden bg-stage-raised border-2 transition-all ${compact ? "h-11 w-16 shrink-0" : tile.isScreen ? "flex-1 min-w-0" : ""} ${
        speaking ? "border-brand-zego shadow-lg shadow-brand-zego/20" : "border-transparent"
      }`}
    >
      <video
        ref={attachStream}
        autoPlay
        playsInline
        // เสียงตัวเองต้องปิด ไม่งั้นหอน — เสียงคนอื่นต้องเปิด ไม่งั้นประชุมแล้วไม่ได้ยิน
        muted={tile.isLocal}
        // จอที่แชร์ต้องเห็นครบทั้งภาพและตัวหนังสือไม่กลับด้าน
        className={`w-full h-full ${tile.isScreen ? "object-contain" : tile.isLocal ? "object-cover scale-x-[-1]" : "object-cover"} ${
          tile.cameraOn ? "" : "invisible"
        }`}
      />

      {!tile.cameraOn && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className={`rounded-full bg-white/10 flex items-center justify-center font-bold ${compact ? "h-7 w-7 text-sm" : "h-16 w-16 text-2xl"}`}>
            {(tile.userName.split(" ")[1] ?? tile.userName).charAt(0)}
          </div>
        </div>
      )}

      <div className={`${compact ? "hidden" : "flex"} absolute bottom-2 left-2 ${tile.isScreen ? "max-w-1/2" : "right-2"} items-center justify-between gap-2 text-caption bg-black/50 backdrop-blur px-2 py-0.5 rounded`}>
        <span className="truncate">
          {label}
          {tile.isLocal && !tile.isScreen && " (คุณ)"}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {!tile.micOn && !tile.isScreen && (
            <span className="material-symbols-outlined text-compact text-destructive/80">mic_off</span>
          )}
          {speaking && tile.micOn && (
            <span className="material-symbols-outlined text-compact text-brand-zego">graphic_eq</span>
          )}
        </span>
      </div>
    </div>
  );
}

function ControlButton({
  icon,
  active,
  danger,
  highlight,
  onClick,
  title,
}: {
  icon: string;
  active: boolean;
  danger?: boolean;
  highlight?: boolean;
  onClick: () => void;
  title: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`h-11 w-11 shrink-0 rounded-full flex items-center justify-center transition-colors focus-visible:ring-2 focus-visible:ring-brand-zego focus-visible:outline-none ${
        danger
          ? "bg-destructive/80 hover:bg-destructive text-white"
          : highlight
          ? "bg-brand-zego hover:bg-brand-zego/80 text-white"
          : active
          ? "bg-white/10 hover:bg-white/20 text-white"
          : "bg-white/5 hover:bg-white/10 text-white/60"
      }`}
    >
      <span className="material-symbols-outlined text-xl" aria-hidden="true">{icon}</span>
    </button>
  );
}
