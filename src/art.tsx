import { useId } from "react";

export function Mark() {
  return (
    <svg viewBox="0 0 50 42" width="49" height="42" aria-hidden="true">
      <g
        transform="rotate(-32 25 21)"
        fill="none"
        stroke="currentColor"
        strokeWidth="4"
      >
        <ellipse cx="25" cy="21" rx="24" ry="15.6" />
        <ellipse cx="25" cy="21" rx="15.5" ry="9.5" />
        <ellipse cx="25" cy="21" rx="6" ry="3.1" fill="currentColor" />
      </g>
    </svg>
  );
}

export function Record({ playing, side }: { playing: boolean; side: string }) {
  return (
    <div className="art" aria-hidden="true">
      <div className="plinth" />
      <div className="disc">
        <div className="grooves" />
        <div className="shine" />
        <svg
          viewBox="0 0 200 200"
          className={"label " + (playing ? "spinning" : "")}
        >
          <circle cx="100" cy="100" r="100" fill="#ff5c32" />
          <path
            d="M1 97Q92 48 170 29A100 100 0 0 1 199 101Q110 115 30 170A100 100 0 0 1 1 97"
            fill="#fa4923"
          />
          <g transform="rotate(-22 100 100)" fill="#191815">
            <text
              x="100"
              y="62"
              textAnchor="middle"
              fontSize="30"
              fontFamily="Bricolage Grotesque"
              fontWeight="800"
              letterSpacing="-1.7"
            >
              Spinroom
            </text>
            <text
              x="100"
              y="74"
              textAnchor="middle"
              fontSize="6"
              fontWeight="bold"
              letterSpacing="2.1"
            >
              STEREO
            </text>
            <path
              d="M11 92h42m-42 17h42m94-17h42m-42 17h42"
              stroke="#191815"
              strokeWidth="1.5"
            />
            <text
              x="32"
              y="104"
              textAnchor="middle"
              fontSize="10"
              fontWeight="900"
            >
              33 ⅓
            </text>
            <text
              x="168"
              y="104"
              textAnchor="middle"
              fontSize="10"
              fontWeight="900"
            >
              SIDE {side}
            </text>
            <g
              transform="translate(100 149) rotate(-30)"
              fill="none"
              stroke="#191815"
              strokeWidth="3.5"
            >
              <ellipse rx="23" ry="13" />
              <ellipse rx="15" ry="8" />
              <ellipse rx="6" ry="3" fill="#191815" />
            </g>
          </g>
          <circle
            cx="100"
            cy="100"
            r="36"
            stroke="#952208"
            opacity=".3"
            strokeWidth="2"
            fill="none"
          />
        </svg>
        <div className="spindle" />
      </div>
      <svg viewBox="0 0 200 340" className="arm">
        <defs>
          <linearGradient id="silver" x1="0" x2="1" y1=".4" y2=".6">
            <stop stopColor="#383732" />
            <stop offset=".15" stopColor="#c0bdb7" />
            <stop offset=".4" stopColor="#fffef4" />
            <stop offset=".7" stopColor="#d7d4cb" />
            <stop offset="1" stopColor="#66635c" />
          </linearGradient>
          <radialGradient id="steel" cx=".35" cy=".2" r=".8">
            <stop stopColor="#fff" />
            <stop offset=".6" stopColor="#d2cfc8" />
            <stop offset="1" stopColor="#807d78" />
          </radialGradient>
        </defs>
        <circle
          cx="145"
          cy="54"
          r="40"
          fill="#1e1e1b"
          stroke="#111"
          strokeWidth="5"
        />
        <circle
          cx="145"
          cy="54"
          r="31"
          fill="url(#steel)"
          stroke="#333"
          strokeWidth="3"
        />
        <path
          d="M150 31L93 230Q91 238 85 245L44 280"
          stroke="#212122"
          strokeWidth="16"
          fill="none"
        />
        <path
          d="M150 31L93 230Q91 238 85 245L44 280"
          stroke="url(#silver)"
          strokeWidth="13"
          fill="none"
        />
        <path
          d="M143 56L92 230Q90 237 82 245L42 279"
          stroke="#fff"
          strokeWidth="2"
          opacity=".5"
          fill="none"
        />
        <g transform="rotate(16 145 54)">
          <rect
            x="131"
            y="-13"
            width="28"
            height="110"
            rx="5"
            fill="#20201f"
            stroke="#141413"
            strokeWidth="2"
          />
          <rect
            x="122"
            y="-16"
            width="46"
            height="42"
            rx="4"
            fill="url(#silver)"
          />
          <circle cx="145" cy="54" r="17" fill="#12110f" />
          <circle cx="145" cy="54" r="12" fill="url(#steel)" />
        </g>
        <g transform="translate(65 262) rotate(48)">
          <rect x="-10" y="-9" width="20" height="32" fill="#181716" />
          <rect x="-17" y="5" width="34" height="56" rx="5" fill="#161615" />
          <path d="M-13 9h26v44h-26z" fill="#f3f0e5" />
          <path d="M-9 13h18v7h-18zm0 11h18v7h-18z" fill="#292827" />
          <path
            d="M12 20l28 3"
            stroke="#272625"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <rect x="-9" y="53" width="18" height="9" fill="#ff5c32" />
        </g>
      </svg>
      <div className="grain" />
    </div>
  );
}

const palettes = [
  ["#f3bb62", "#ed5528", "#2b2132"],
  ["#ffc7d3", "#c34269", "#403073"],
  ["#3b51cc", "#94cffa", "#f7dfb4"],
  ["#07847f", "#cadc78", "#1b323b"],
  ["#231f23", "#f47752", "#f1eada"],
  ["#8381e2", "#ffd1a0", "#422985"],
  ["#efd44e", "#312728", "#eb5930"],
  ["#b0c5ec", "#eb6f4a", "#263955"],
];
// Locally drawn sleeves keep guest displays light even on a large library.
export function Sleeve({ seed }: { seed: string }) {
  const key = useId();
  const i = Array.from(seed).reduce(
    (h, c) => (h * 31 + c.charCodeAt(0)) % 7919,
    0,
  );
  const [a, b, c] = palettes[i % palettes.length];
  return (
    <svg viewBox="0 0 64 64" className="sleeve" aria-hidden="true">
      <defs>
        <linearGradient id={key} x1=".3" y1="0" x2=".7" y2="1">
          <stop stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
      </defs>
      <rect width="64" height="64" fill={"url(#" + key + ")"} />
      {
        [
          <g>
            <circle cx="26" cy="23" r="16" fill={b} />
            <path d="M-8 43L20 26L37 42L64 25V64H0" fill={c} />
            <path d="M-4 60L43 36L64 49V64H0" fill={a} />
          </g>,
          <g transform="rotate(42 32 32)">
            {Array.from({ length: 7 }, (_, i) => (
              <ellipse
                key={i}
                cx="30"
                cy={10 + i * 8}
                rx="29"
                ry="9"
                stroke={a}
                strokeWidth="1.8"
                fill={c}
              />
            ))}
          </g>,
          <g>
            {Array.from({ length: 10 }, (_, i) => (
              <circle
                key={i}
                cx="0"
                cy="64"
                r={70 - i * 6}
                stroke={i % 2 ? c : b}
                strokeWidth="5"
                fill="none"
              />
            ))}
          </g>,
          <g>
            {Array.from({ length: 11 }, (_, i) => (
              <ellipse
                key={i}
                rx="8"
                ry="19"
                cx="32"
                cy="12"
                transform={"rotate(" + i * 33 + " 32 32)"}
                fill={b}
                stroke={c}
                strokeWidth="1"
              />
            ))}
            <circle cx="32" cy="32" r="11" fill={c} />
          </g>,
          <g>
            <path d="M0 35C25 40 14 -5 39 5S43 33 65 24V65H0" fill={a} />
            <path d="M0 44Q31 54 28 26T65 34V64H0" fill={c} />
            <circle cx="48" cy="46" r="13" fill={b} />
          </g>,
        ][i % 5]
      }
    </svg>
  );
}
