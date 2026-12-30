/** Theme colours come from the workspace, so both skies render without JS. */
export function Horizon() {
  return (
    <svg className="jh-scene" viewBox="0 0 610 190" preserveAspectRatio="none" aria-hidden="true">
      <circle cx="428" cy="76" r="62" fill="var(--sun)" opacity=".15" />
      <circle cx="428" cy="76" r="43" fill="var(--sun)" />
      <g className="jh-stars" fill="var(--sun)">
        <circle cx="444" cy="62" r="39" fill="var(--sky)" />
        {Array.from({ length: 44 }, (_, i) => (
          <circle key={i} cx={(i * 173) % 609} cy={(i * 47) % 90} r={i % 4 ? 1 : 1.7} />
        ))}
      </g>
      <path className="jh-birds" fill="none" stroke="var(--near)" strokeWidth="2"
        d="M270 48q8 -3 13 5q4 -8 13 -8 M307 36q6 -2 10 4q3 -6 10 -7 M229 65q6 -2 10 4q4 -6 11 -7"/>
      <path fill="var(--ridge)" d="M0 151L97 108L155 119L263 70L296 84L332 77L384 106L421 97L447 103L528 59L550 65L610 35V190H0Z"/>
      <path fill="var(--mid)" d="M0 137Q78 90 242 136L327 110L369 117L475 91L500 94L610 57V190H0Z"/>
      <path fill="var(--near)" d="M0 157Q260 158 331 141T610 89V190H0Z"/>
      <path fill="var(--tree)" d="M0 190Q300 163 403 151L610 100V190Z"/>
      <g fill="var(--tree)">
        {Array.from({ length: 67 }, (_, i) => {
          const y = 189 - 88 * (i / 66) ** 2;
          const scale = (0.38 + (i * 37 % 29) / 42) * (0.5 + i / 88);
          return <path key={i} transform={`translate(${i * 9.4} ${y}) scale(${scale})`}
            d="M0 -36L-6 -20H-3L-9 -10H-5L-12 1H-2V18H2V1H12L5 -10H9L3 -20H6Z"/>;
        })}
      </g>
    </svg>
  );
}
