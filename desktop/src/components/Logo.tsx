// The Gompei Power logo: Gompei with a charge meter round him. On a white
// disc, so it reads the same on light and dark backgrounds.
import { CSSProperties } from 'react';
import { LOGO_BARS, LOGO_BOLT, LOGO_CRIMSON, LOGO_GOAT, LOGO_GRAY, LOGO_H, LOGO_LIT_FROM, LOGO_LIT_TO, LOGO_RING, LOGO_W } from './logoPaths';

/** `charge` fills the meter bar by bar, the way the rack lights up, instead of drawing it still. */
export function Logo({ size = 34, charge = false, className, title }: { size?: number; charge?: boolean; className?: string; title?: string }) {
  return (
    <svg
      className={`logo${charge ? ' charge' : ''}${className ? ' ' + className : ''}`}
      width={size}
      height={size}
      viewBox={`0 0 ${LOGO_W} ${LOGO_H}`}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <circle cx={LOGO_W / 2} cy={LOGO_H / 2} r={Math.min(LOGO_W, LOGO_H) / 2 - 1} fill="#ffffff" />
      <path fill={LOGO_GRAY} fillRule="evenodd" d={LOGO_RING} />
      {LOGO_BARS.map((d, k) => {
        const lit = k >= LOGO_LIT_FROM && k <= LOGO_LIT_TO;
        // the meter fills from the bottom of the arc up, as a charge would
        const step = LOGO_LIT_TO - k;
        return (
          <path
            key={k}
            d={d}
            fill={lit ? LOGO_CRIMSON : LOGO_GRAY}
            className={lit ? 'logo-bar' : undefined}
            style={lit && charge ? ({ animationDelay: `${0.25 + step * 0.12}s` } as CSSProperties) : undefined}
          />
        );
      })}
      <path fill={LOGO_CRIMSON} fillRule="evenodd" d={LOGO_GOAT} />
      <path fill={LOGO_CRIMSON} d={LOGO_BOLT} />
    </svg>
  );
}
