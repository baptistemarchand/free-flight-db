<script lang="ts">
  // Lines are for the phone drawing, where a source card is 66 units wide and a use card 84.
  const SOURCES = [
    { label: 'XCTrack', lines: ['XCTrack'] },
    { label: 'SeeYou Navigator', lines: ['SeeYou', 'Navigator'] },
    { label: 'Syride', lines: ['Syride'] },
    { label: 'Flymaster', lines: ['Flymaster'] },
    { label: 'Skytraxx', lines: ['Skytraxx'] },
  ];
  const USES = [
    { label: 'XContest', lines: ['XContest'], next: false },
    { label: 'DHV-XC', lines: ['DHV-XC'], next: false },
    { label: 'skydrats.com', lines: ['skydrats.com'], next: false },
    { label: 'Your next app?', lines: ['Your next', 'app?'], next: true },
  ];

  const BLUE = '#0064c8';
  const description = `Flights recorded with ${SOURCES.map((s) => s.label).join(', ')} flow into the Free Flight Database, whose data feeds ${USES.map((u) => u.label).join(', ')}.`;

  // Wide drawing: sources left, database centre, uses right. Each band is 10 units
  // thick and the bands sit side by side where they meet the cylinder.
  const CY = 195;
  const sourceY = (i: number) => 75 + i * 60;
  const useY = (j: number) => 90 + j * 75;
  const wideIn = (i: number) => {
    const y = sourceY(i);
    const y1 = CY - 15 + i * 10;
    return `M200 ${y} C290 ${y}, 290 ${y1}, 393 ${y1}`;
  };
  const wideOut = (j: number) => {
    const y = useY(j);
    const y0 = CY - 15 + j * 10;
    return `M507 ${y0} C610 ${y0}, 610 ${y}, 698 ${y}`;
  };

  // Phone drawing: sources on top, database in the middle, uses at the bottom.
  const sourceX = (i: number) => 36 + i * 72;
  const useX = (j: number) => 45 + j * 90;
  const tallIn = (i: number) => {
    const x = sourceX(i);
    const x1 = 160 + i * 10;
    return `M${x} 64 C${x} 120, ${x1} 120, ${x1} 178`;
  };
  const tallOut = (j: number) => {
    const x = useX(j);
    const x0 = 165 + j * 10;
    return `M${x0} 255 C${x0} 295, ${x} 290, ${x} 330`;
  };
</script>

{#snippet band(d: string, faint: boolean)}
  <path {d} fill="none" stroke={BLUE} stroke-opacity={faint ? 0.07 : 0.16} stroke-width="10" />
  <path {d} fill="none" stroke={BLUE} stroke-opacity={faint ? 0.4 : 0.7} stroke-width="2" class="flow" />
{/snippet}

{#snippet header(x: number, y: number, text: string)}
  <text {x} {y} text-anchor="middle" font-size="12" letter-spacing="1" fill="#6b7280">{text}</text>
{/snippet}

<figure class="m-0">
  <svg class="hidden md:block" viewBox="0 0 900 345" role="img" aria-label={description}>
    {@render header(110, 22, 'RECORD & UPLOAD')}
    {@render header(450, 22, 'OPEN DATABASE')}
    {@render header(790, 22, 'BUILD ON IT')}

    {#each SOURCES as _, i (i)}
      {@render band(wideIn(i), false)}
    {/each}
    {#each USES as use, j (j)}
      {@render band(wideOut(j), use.next)}
    {/each}

    {#each SOURCES as source, i (source.label)}
      <rect x="20" y={sourceY(i) - 20} width="180" height="40" rx="8" fill="#fff" stroke="#d1d5db" />
      <text x="110" y={sourceY(i) + 5} text-anchor="middle" font-size="15" font-weight="500" fill="#1a1a1a">
        {source.label}
      </text>
    {/each}
    {#each USES as use, j (use.label)}
      <rect
        class:next={use.next}
        x="700"
        y={useY(j) - 20}
        width="180"
        height="40"
        rx="8"
        fill="#fff"
        stroke="#d1d5db"
      />
      <text
        x="790"
        y={useY(j) + 5}
        text-anchor="middle"
        font-size="15"
        font-weight="500"
        fill={use.next ? BLUE : '#1a1a1a'}
      >
        {use.label}
      </text>
    {/each}

    <path d="M392 150 V236 A58 14 0 0 0 508 236 V150" fill="#fff" stroke={BLUE} stroke-width="2" />
    <ellipse cx="450" cy="150" rx="58" ry="14" fill="#eff6ff" stroke={BLUE} stroke-width="2" />
    <path d="M392 178 A58 14 0 0 0 508 178" fill="none" stroke={BLUE} stroke-opacity=".35" />
    <path d="M392 207 A58 14 0 0 0 508 207" fill="none" stroke={BLUE} stroke-opacity=".35" />
    <text x="450" y="205" text-anchor="middle" font-size="28" font-weight="800" letter-spacing="-1.5">
      <tspan fill="#1a1a1a">FF</tspan><tspan fill={BLUE}>DB</tspan>
    </text>
    <text x="450" y="282" text-anchor="middle" font-size="13" fill="#6b7280">Free Flight Database</text>
  </svg>

  <svg class="md:hidden" viewBox="0 0 360 400" role="img" aria-label={description}>
    {@render header(180, 14, 'RECORD & UPLOAD')}
    {@render header(180, 392, 'BUILD ON IT')}

    {#each SOURCES as _, i (i)}
      {@render band(tallIn(i), false)}
    {/each}
    {#each USES as use, j (j)}
      {@render band(tallOut(j), use.next)}
    {/each}

    {#each SOURCES as source, i (source.label)}
      <rect x={sourceX(i) - 33} y="24" width="66" height="40" rx="8" fill="#fff" stroke="#d1d5db" />
      <text text-anchor="middle" font-size="12" font-weight="500" fill="#1a1a1a">
        {#each source.lines as line, k (k)}
          <tspan x={sourceX(i)} y={48 + (k - (source.lines.length - 1) / 2) * 14}>{line}</tspan>
        {/each}
      </text>
    {/each}
    {#each USES as use, j (use.label)}
      <rect class:next={use.next} x={useX(j) - 42} y="330" width="84" height="40" rx="8" fill="#fff" stroke="#d1d5db" />
      <text text-anchor="middle" font-size="12" font-weight="500" fill={use.next ? BLUE : '#1a1a1a'}>
        {#each use.lines as line, k (k)}
          <tspan x={useX(j)} y={354 + (k - (use.lines.length - 1) / 2) * 14}>{line}</tspan>
        {/each}
      </text>
    {/each}

    <path d="M130 176 V250 A50 12 0 0 0 230 250 V176" fill="#fff" stroke={BLUE} stroke-width="2" />
    <ellipse cx="180" cy="176" rx="50" ry="12" fill="#eff6ff" stroke={BLUE} stroke-width="2" />
    <path d="M130 200 A50 12 0 0 0 230 200" fill="none" stroke={BLUE} stroke-opacity=".35" />
    <path d="M130 225 A50 12 0 0 0 230 225" fill="none" stroke={BLUE} stroke-opacity=".35" />
    <text x="180" y="225" text-anchor="middle" font-size="24" font-weight="800" letter-spacing="-1.2">
      <tspan fill="#1a1a1a">FF</tspan><tspan fill={BLUE}>DB</tspan>
    </text>
  </svg>
</figure>

<style>
  svg {
    width: 100%;
    height: auto;
  }
  .next {
    fill: #eff6ff;
    stroke: #0064c8;
    stroke-width: 1.5;
    stroke-dasharray: 5 4;
  }
  .flow {
    stroke-dasharray: 4 10;
    animation: flow 0.9s linear infinite;
  }
  @keyframes flow {
    to {
      stroke-dashoffset: -14;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .flow {
      animation: none;
    }
  }
</style>
