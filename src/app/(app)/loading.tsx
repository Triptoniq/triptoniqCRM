import { AirplaneTilt, Cloud } from "@phosphor-icons/react/dist/ssr";

/** Shown in the content pane while the next tab's server data loads
 *  (sidebar + top bar stay put): a small plane flying through drifting
 *  clouds. Keyframes live in globals.css under "tab loader". */

// [top px, size px, duration s, delay s, in front of the plane?]
const CLOUDS: [number, number, number, number, boolean][] = [
  [4, 16, 3.4, 0, false],
  [40, 14, 3.8, -2.2, false],
  [22, 22, 2.2, -0.6, true],
  [36, 18, 2.6, -1.8, true],
];

export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="tt-loader flex min-h-[50vh] items-center justify-center">
      <div className="tt-sky relative h-16 w-[120px] overflow-hidden">
        {CLOUDS.map(([top, size, dur, delay, front], i) => (
          <Cloud
            key={i}
            size={size}
            weight="fill"
            aria-hidden
            className={`tt-cloud absolute left-0 ${front ? "z-20 text-[#C9D4E6]" : "z-0 text-[#DDE4EF]"}`}
            style={{ top, animationDuration: `${dur}s`, animationDelay: `${delay}s` }}
          />
        ))}
        <AirplaneTilt
          size={30}
          weight="fill"
          aria-hidden
          className="tt-plane absolute top-[17px] left-[45px] z-10 text-tt-navy"
        />
      </div>
    </div>
  );
}
