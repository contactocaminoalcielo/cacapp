import React, { useEffect, useState } from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  Easing,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
  continueRender,
  delayRender,
} from "remotion";

/* ------------------------------------------------------------------ */
/* Short vertical (1080x1920) — YouTube Shorts.                        */
/*                                                                     */
/* Regla de diseño: NINGUNA foto se recorta. Cada foto se muestra      */
/* entera dentro de una tarjeta, sobre una copia desenfocada de sí     */
/* misma que llena la pantalla. Así da igual si la familia mandó la    */
/* foto vertical, horizontal o cuadrada: nunca se cortan orejas ni     */
/* caras, y no hay que encuadrar a mano.                               */
/* ------------------------------------------------------------------ */

const DEEP = "#1b2a19";
const GOLD = "#C4A87A";
const GOLD_SOFT = "#E3D2AE";
const CREAM = "#F5F1E8";

export const FPS = 30;
const INTRO = 75; // 2,5 s — nombre
const SHOT = 105; // 3,5 s por foto
const OUTRO = 120; // 4 s — frase y firma
const CROSS = 18; // fundido entre planos

export const shortDuration = (photos: number) =>
  INTRO + Math.max(1, Math.min(8, photos)) * SHOT + OUTRO;

const FONTS = [
  { family: "PlayfairV", file: "fonts/Playfair.ttf", weight: "400 900" },
  { family: "Cormorant", file: "fonts/Cormorant-SemiBold.ttf", weight: "600" },
  { family: "CormorantR", file: "fonts/Cormorant-Regular.ttf", weight: "400" },
];

const useFonts = () => {
  const [handle] = useState(() => delayRender("fonts"));
  useEffect(() => {
    Promise.all(
      FONTS.map((f) => {
        const ff = new FontFace(f.family, `url(${staticFile(f.file)})`, { weight: f.weight });
        // @ts-ignore
        document.fonts.add(ff);
        return ff.load();
      })
    )
      .then(() => continueRender(handle))
      .catch(() => continueRender(handle));
  }, [handle]);
};

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const ease = Easing.out(Easing.cubic);

/** Opacidad de un tramo [from, to) con fundido de entrada y salida. */
const span = (frame: number, from: number, to: number, first = false, last = false) =>
  Math.min(
    first ? 1 : interpolate(frame, [from - CROSS / 2, from + CROSS / 2], [0, 1], clamp),
    last ? 1 : interpolate(frame, [to - CROSS / 2, to + CROSS / 2], [1, 0], clamp)
  );

const rise = (frame: number, start: number, dur = 22, dy = 28) => {
  const p = interpolate(frame, [start, start + dur], [0, 1], { ...clamp, easing: ease });
  return { opacity: p, transform: `translateY(${(1 - p) * dy}px)` };
};

/* Fondo: la misma foto, ampliada y desenfocada, oscurecida con el verde de marca. */
const Backdrop: React.FC<{ src: string; opacity: number; drift: number }> = ({ src, opacity, drift }) => (
  <AbsoluteFill style={{ opacity }}>
    <Img
      src={src}
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
        filter: "blur(46px) saturate(1.15)",
        transform: `scale(${1.25 + drift * 0.06})`,
      }}
    />
    <AbsoluteFill
      style={{ background: "linear-gradient(180deg, rgba(27,42,25,0.72) 0%, rgba(27,42,25,0.42) 38%, rgba(27,42,25,0.86) 100%)" }}
    />
  </AbsoluteFill>
);

/* Tarjeta con la foto ENTERA (contain) y un movimiento lento que alterna de sentido. */
const Card: React.FC<{ src: string; local: number; index: number; opacity: number }> = ({ src, local, index, opacity }) => {
  const t = interpolate(local, [0, SHOT], [0, 1], clamp);
  const dir = index % 2 === 0 ? 1 : -1;
  const scale = 1 + 0.045 * t;
  const enter = interpolate(local, [-CROSS / 2, CROSS], [0.96, 1], { ...clamp, easing: ease });
  return (
    <AbsoluteFill style={{ opacity, alignItems: "center", justifyContent: "center" }}>
      <div
        style={{
          width: 936,
          height: 1180,
          marginTop: -110,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          transform: `scale(${enter * scale}) translateX(${dir * (t - 0.5) * 14}px)`,
        }}
      >
        <Img
          src={src}
          style={{
            maxWidth: "100%",
            maxHeight: "100%",
            objectFit: "contain",
            borderRadius: 34,
            border: `5px solid ${GOLD_SOFT}`,
            boxShadow: "0 34px 80px rgba(0,0,0,0.55), 0 6px 18px rgba(0,0,0,0.35)",
          }}
        />
      </div>
    </AbsoluteFill>
  );
};

const Divider: React.FC<{ grow: number; width?: number }> = ({ grow, width = 130 }) => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 16 }}>
    <div style={{ height: 2, width: width * grow, background: `linear-gradient(90deg, rgba(196,168,122,0), ${GOLD})` }} />
    <div style={{ width: 11, height: 11, transform: `rotate(45deg) scale(${grow})`, background: GOLD }} />
    <div style={{ height: 2, width: width * grow, background: `linear-gradient(90deg, ${GOLD}, rgba(196,168,122,0))` }} />
  </div>
);

/** Tamaño de letra que hace caber un texto en el ancho disponible. */
const fit = (text: string, base: number, perLine: number, min: number) =>
  Math.max(min, Math.min(base, Math.round((base * perLine) / Math.max(perLine, text.length))));

export type ShortProps = {
  name: string;
  date?: string;
  photos: string[];
  // Una palabra o frase corta por foto (las «cualidades» que escribió la familia). Opcional.
  captions?: string[];
  frase?: string;
};

export const Short: React.FC<ShortProps> = ({ name, date = "", photos, captions = [], frase = "Siempre en nuestro corazón" }) => {
  useFonts();
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const list = photos.slice(0, 8);
  const n = list.length;
  const outroAt = INTRO + n * SHOT;

  // La foto de fondo cambia con cada plano; en la entrada y el cierre se usan la primera y la última.
  const shotAt = (i: number) => INTRO + i * SHOT;
  const fade = Math.min(
    interpolate(frame, [0, 14], [0, 1], clamp),
    interpolate(frame, [durationInFrames - 16, durationInFrames - 1], [1, 0], clamp)
  );
  const volume = (f: number) =>
    0.9 * Math.min(interpolate(f, [0, 20], [0, 1], clamp), interpolate(f, [durationInFrames - 45, durationInFrames - 2], [1, 0], clamp));

  const introOp = interpolate(frame, [INTRO - CROSS, INTRO], [1, 0], clamp);
  const outroOp = interpolate(frame, [outroAt - CROSS / 2, outroAt + CROSS], [0, 1], clamp);
  const nameSize = fit(name, 132, 9, 64);

  return (
    <AbsoluteFill style={{ background: DEEP }}>
      <Audio src={staticFile("audio/memorial.mp3")} loop volume={volume} />

      <AbsoluteFill style={{ opacity: fade }}>
        {/* Fondos */}
        {list.map((src, i) => {
          const from = i === 0 ? 0 : shotAt(i);
          const to = i === n - 1 ? durationInFrames : shotAt(i + 1);
          const op = span(frame, from, to, i === 0, i === n - 1);
          return op > 0 ? <Backdrop key={i} src={src} opacity={op} drift={(frame - from) / (to - from)} /> : null;
        })}

        {/* Fotos */}
        {list.map((src, i) => {
          const from = shotAt(i);
          const to = from + SHOT;
          const op = Math.min(
            interpolate(frame, [from - CROSS / 2, from + CROSS / 2], [0, 1], clamp),
            interpolate(frame, [to - CROSS / 2, to + CROSS / 2], [1, 0], clamp)
          );
          return op > 0 ? <Card key={i} src={src} local={frame - from} index={i} opacity={op} /> : null;
        })}

        {/* Avance, como en las historias */}
        <div style={{ position: "absolute", top: 86, left: 72, right: 72, display: "flex", gap: 10, opacity: (1 - introOp) * (1 - outroOp) }}>
          {list.map((_, i) => {
            const p = interpolate(frame, [shotAt(i), shotAt(i) + SHOT], [0, 1], clamp);
            return (
              <div key={i} style={{ flex: 1, height: 5, borderRadius: 3, background: "rgba(245,241,232,0.28)", overflow: "hidden" }}>
                <div style={{ width: `${p * 100}%`, height: "100%", background: GOLD_SOFT }} />
              </div>
            );
          })}
        </div>

        {/* Pie de cada foto: nombre pequeño y, si la familia la escribió, su cualidad */}
        {list.map((_, i) => {
          const from = shotAt(i);
          const local = frame - from;
          if (local < -CROSS || local > SHOT + CROSS) return null;
          const caption = (captions[i] || "").trim();
          const out = interpolate(local, [SHOT - CROSS, SHOT - 2], [1, 0], clamp);
          return (
            <div key={i} style={{ position: "absolute", left: 70, right: 70, bottom: 150, textAlign: "center", opacity: out }}>
              {caption ? (
                <div
                  style={{
                    fontFamily: "PlayfairV, serif",
                    fontWeight: 600,
                    fontStyle: "italic",
                    fontSize: fit(caption, 84, 16, 44),
                    lineHeight: 1.12,
                    color: CREAM,
                    textShadow: "0 3px 18px rgba(0,0,0,0.55)",
                    ...rise(local, 10),
                  }}
                >
                  {caption}
                </div>
              ) : null}
              <div
                style={{
                  marginTop: caption ? 22 : 0,
                  fontFamily: "Cormorant, serif",
                  fontWeight: 600,
                  fontSize: 34,
                  letterSpacing: 10,
                  textTransform: "uppercase",
                  color: GOLD_SOFT,
                  ...rise(local, caption ? 20 : 10, 22, 16),
                }}
              >
                {name}
              </div>
            </div>
          );
        })}

        {/* Entrada */}
        {introOp > 0 ? (
          <AbsoluteFill style={{ opacity: introOp, alignItems: "center", justifyContent: "center", padding: "0 70px", textAlign: "center" }}>
            <div style={{ fontFamily: "Cormorant, serif", fontWeight: 600, fontSize: 40, letterSpacing: 14, textTransform: "uppercase", color: GOLD_SOFT, ...rise(frame, 8) }}>
              En memoria de
            </div>
            <div
              style={{
                fontFamily: "PlayfairV, serif",
                fontWeight: 700,
                fontSize: nameSize,
                lineHeight: 1.04,
                color: CREAM,
                marginTop: 18,
                textTransform: "uppercase",
                letterSpacing: interpolate(frame, [16, 60], [18, 6], { ...clamp, easing: ease }),
                textShadow: "0 4px 26px rgba(0,0,0,0.5)",
                ...rise(frame, 16, 28, 34),
              }}
            >
              {name}
            </div>
            <div style={{ marginTop: 30 }}>
              <Divider grow={interpolate(frame, [34, 58], [0, 1], { ...clamp, easing: ease })} />
            </div>
          </AbsoluteFill>
        ) : null}

        {/* Cierre */}
        {outroOp > 0 ? (
          <AbsoluteFill style={{ opacity: outroOp }}>
            <AbsoluteFill style={{ background: "rgba(27,42,25,0.62)" }} />
            <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", padding: "0 84px", textAlign: "center" }}>
              <div
                style={{
                  fontFamily: "CormorantR, serif",
                  fontStyle: "italic",
                  fontSize: fit(frase, 76, 22, 44),
                  lineHeight: 1.2,
                  color: CREAM,
                  textShadow: "0 3px 20px rgba(0,0,0,0.5)",
                  ...rise(frame, outroAt + 12, 26),
                }}
              >
                {frase}
              </div>
              <div style={{ marginTop: 40 }}>
                <Divider grow={interpolate(frame, [outroAt + 30, outroAt + 54], [0, 1], { ...clamp, easing: ease })} width={150} />
              </div>
              <div
                style={{
                  marginTop: 34,
                  fontFamily: "PlayfairV, serif",
                  fontWeight: 700,
                  fontSize: fit(name, 88, 12, 52),
                  letterSpacing: 8,
                  textTransform: "uppercase",
                  color: GOLD_SOFT,
                  ...rise(frame, outroAt + 38, 24),
                }}
              >
                {name}
              </div>
              {date ? (
                <div style={{ marginTop: 10, fontFamily: "Cormorant, serif", fontWeight: 600, fontSize: 40, letterSpacing: 4, color: CREAM, opacity: 0.9, ...rise(frame, outroAt + 48, 22, 14) }}>
                  {date}
                </div>
              ) : null}
            </AbsoluteFill>
            <div style={{ position: "absolute", bottom: 170, left: 0, right: 0, display: "flex", justifyContent: "center", ...rise(frame, outroAt + 58, 24, 16) }}>
              <div style={{ background: CREAM, borderRadius: 28, padding: "18px 34px", boxShadow: "0 14px 40px rgba(0,0,0,0.35)" }}>
                <Img src={staticFile("img/logo.png")} style={{ width: 250, display: "block" }} />
              </div>
            </div>
          </AbsoluteFill>
        ) : null}

        {/* Viñeta */}
        <AbsoluteFill style={{ boxShadow: "inset 0 0 260px rgba(0,0,0,0.42)", pointerEvents: "none" }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
