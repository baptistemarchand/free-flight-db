<script lang="ts">
  import { formatDistance, formatDuration, formatEpochDate, formatScore } from '$lib/format';
  import { formatRoute } from '$lib/xc-route';
  import type { PageProps } from './$types';

  const { data }: PageProps = $props();
  const stats = $derived(data.stats);

  const maxCount = $derived(Math.max(1, ...stats.perYear.map((y) => y.count)));
  /** 1,234 -> "1.2k", 14,753 -> "15k"; below 1,000 the number as is. */
  function compact(n: number): string {
    if (n < 1000) return String(n);
    const k = n / 1000;
    return `${k < 10 ? k.toFixed(1).replace(/\.0$/, '') : Math.round(k)}k`;
  }

  /** More bars than this and a phone has no room for their labels. */
  const MAX_LABELLED = 10;

  const maxBest = $derived(Math.max(1, ...stats.bestPerYear.map((y) => y.score)));

  // JSON from the snapshot carries no order: rank by what the chart shows.
  const gliders = $derived([...stats.perGlider].sort((a, b) => b.median - a.median || b.flights - a.flights));
  const maxMedian = $derived(Math.max(1, ...gliders.map((g) => g.median)));

  // Flights are only counted up to the last refresh, so its year is the one that can be partial.
  const partialYear = $derived(String(new Date(stats.computedAt * 1000).getUTCFullYear()));
</script>

<svelte:head>
  <title>Stats - Free Flight Database</title>
</svelte:head>

<h1>Stats</h1>
<p class="muted">Snapshot computed {formatEpochDate(stats.computedAt)}.</p>

<p class="total"><strong>{stats.flightCount.toLocaleString('en')}</strong> flights</p>

<ul class="records">
  {#if stats.longest}
    <li>
      <a href="/flight/{stats.longest.id}">
        <span class="label">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          Longest flight
        </span>
        <span class="value">{formatDuration(stats.longest.duration_s)}</span>
        <span class="sub">{stats.longest.pilot_name ?? 'Unknown pilot'} · {stats.longest.flight_date}</span>
      </a>
    </li>
  {/if}
  {#if stats.highest}
    <li>
      <a href="/flight/{stats.highest.id}">
        <span class="label">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 20 6-11 4 7 3-4 5 8z" /></svg>
          Highest altitude
        </span>
        <span class="value">{stats.highest.max_altitude?.toLocaleString('en')} m</span>
        <span class="sub">{stats.highest.pilot_name ?? 'Unknown pilot'} · {stats.highest.flight_date}</span>
      </a>
    </li>
  {/if}
  {#if stats.bestDistance}
    <li>
      <a href="/flight/{stats.bestDistance.id}">
        <span class="label">
          <svg viewBox="0 0 24 24" aria-hidden="true"
            ><circle cx="6" cy="19" r="2" /><circle cx="18" cy="5" r="2" /><path
              d="M8 19h8a3 3 0 0 0 0-6H8a3 3 0 0 1 0-6h8"
            /></svg
          >
          Longest distance
        </span>
        <span class="value">{formatDistance(stats.bestDistance.distance_xcontest)}</span>
        <span class="sub">
          {formatRoute(stats.bestDistance.route_xcontest)} · {stats.bestDistance.pilot_name ?? 'Unknown pilot'} · {stats
            .bestDistance.flight_date}
        </span>
      </a>
    </li>
  {/if}
  {#if stats.bestXcontest}
    <li>
      <a href="/flight/{stats.bestXcontest.id}">
        <span class="label">
          <svg viewBox="0 0 24 24" aria-hidden="true"
            ><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" /></svg
          >
          Best score
        </span>
        <span class="value">{formatScore(stats.bestXcontest.score_xcontest)}</span>
        <span class="sub">{stats.bestXcontest.pilot_name ?? 'Unknown pilot'} · {stats.bestXcontest.flight_date}</span>
      </a>
    </li>
  {/if}
</ul>

<h2>Flights per year</h2>
<figure>
  <div
    class="chart"
    class:dense={stats.perYear.length > MAX_LABELLED}
    role="img"
    aria-label="Bar chart of flights per year"
  >
    {#each stats.perYear as y (y.year)}
      <div class="col" title="{y.year}: {y.count.toLocaleString('en')} flights">
        <span class="count">{compact(y.count)}</span>
        <div class="bar" class:partial={y.year === partialYear} style:height="{(y.count / maxCount) * 100}%"></div>
        <span class="year">{y.year}</span>
      </div>
    {/each}
  </div>
  <figcaption class="muted">The lighter bar is the year of the snapshot, which may be incomplete.</figcaption>
</figure>

{#if stats.bestPerYear.length > 0}
  <h2>Best score per year</h2>
  <figure>
    <div class="chart" class:dense={stats.bestPerYear.length > MAX_LABELLED}>
      {#each stats.bestPerYear as y (y.year)}
        <a
          class="col"
          href="/flight/{y.id}"
          title="{y.year}: best score {y.score} pts"
          aria-label="{y.year}: best score {y.score} points, open the flight"
        >
          <span class="count">{Math.round(y.score)}</span>
          <div class="bar" class:partial={y.year === partialYear} style:height="{(y.score / maxBest) * 100}%"></div>
          <span class="year">{y.year}</span>
        </a>
      {/each}
    </div>
    <figcaption class="muted">Best XContest score of each year, in points. Each bar links to its flight.</figcaption>
  </figure>
{/if}

{#if gliders.length > 0}
  <h2>Median score by glider</h2>
  <figure>
    <div class="hchart" role="img" aria-label="Bar chart of the median XContest score of the most flown gliders">
      {#each gliders as g (g.slug)}
        <div
          class="hrow"
          title="{g.brand} {g.model}: median {g.median} pts over {g.flights.toLocaleString('en')} flights"
        >
          <span class="hlabel">
            {g.brand}
            {g.model}
            <span class="hsub">{g.flights.toLocaleString('en')} {g.flights === 1 ? 'flight' : 'flights'}</span>
          </span>
          <span class="htrack">
            <span class="hbar" style:width="calc((100% - 4rem) * {g.median / maxMedian})"></span>
            <span class="hvalue">{Math.round(g.median)} pts</span>
          </span>
        </div>
      {/each}
    </div>
    <figcaption class="muted">
      Best median XContest scores among gliders with at least 50 scored flights. A median says as much about who flies a
      glider as about the glider.
    </figcaption>
  </figure>
{/if}

<style>
  .muted {
    color: #777;
    font-size: 0.9rem;
  }
  .total {
    margin: 1.5rem 0 1rem;
  }
  .total strong {
    font-size: 1.8rem;
  }
  .records {
    list-style: none;
    margin: 0 0 2rem;
    padding: 0;
    background: #fff;
    border: 1px solid #e5e5e5;
    border-radius: 8px;
  }
  .records li + li {
    border-top: 1px solid #e5e5e5;
  }
  .records a {
    display: grid;
    grid-template-columns: 10rem 7rem 1fr;
    align-items: center;
    gap: 0.75rem;
    padding: 0.7rem 1rem;
    color: inherit;
    text-decoration: none;
  }
  .records a:hover {
    background: #f5f9fe;
  }
  .label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: #777;
    font-size: 0.9rem;
  }
  .label svg {
    width: 1.1rem;
    height: 1.1rem;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .value {
    font-weight: 700;
  }
  .sub {
    color: #555;
    font-size: 0.9rem;
  }
  h2 {
    font-size: 1.25rem;
    font-weight: 600;
  }
  figure {
    margin: 0;
  }
  .chart {
    display: flex;
    align-items: flex-end;
    gap: 6px;
    height: 240px;
    padding-top: 1.5rem;
    border-bottom: 1px solid #ccc;
  }
  .col {
    flex: 1;
    min-width: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    position: relative;
  }
  .bar {
    width: 100%;
    background: #0064c8;
    border-radius: 3px 3px 0 0;
    min-height: 1px;
  }
  a.col {
    color: inherit;
    text-decoration: none;
  }
  a.col:hover .bar {
    background: #004a94;
  }
  .bar.partial {
    opacity: 0.45;
  }
  .count {
    font-size: 0.7rem;
    color: #555;
    margin-bottom: 2px;
  }
  .year {
    position: absolute;
    bottom: -1.4rem;
    font-size: 0.75rem;
    color: #555;
  }
  figcaption {
    margin-top: 2rem;
  }
  figure + h2 {
    margin-top: 2.5rem;
  }
  .hchart {
    display: grid;
    gap: 6px;
    margin-top: 1rem;
  }
  .hrow {
    display: grid;
    grid-template-columns: 13rem 1fr;
    align-items: center;
    gap: 0.75rem;
  }
  .hlabel {
    text-align: right;
    font-size: 0.9rem;
    line-height: 1.2;
  }
  .hsub {
    display: block;
    color: #777;
    font-size: 0.75rem;
  }
  .htrack {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
  }
  .hbar {
    flex: none;
    height: 1.1rem;
    background: #0064c8;
    border-radius: 0 3px 3px 0;
    min-width: 1px;
  }
  .hvalue {
    font-size: 0.8rem;
    color: #555;
    white-space: nowrap;
  }
  .hchart + figcaption {
    margin-top: 1rem;
  }
  @media (max-width: 600px) {
    .dense .count,
    .dense .year {
      display: none;
    }
    .chart {
      gap: 3px;
    }
    .dense + figcaption {
      margin-top: 0.75rem;
    }
    .records a {
      grid-template-columns: 1fr auto;
    }
    .sub {
      grid-column: 1 / -1;
    }
    /* Label above its bar: a side column would leave the bars no room. */
    .hrow {
      grid-template-columns: 1fr;
      gap: 2px;
    }
    .hlabel {
      text-align: left;
    }
    .hsub {
      display: inline;
      margin-left: 0.3rem;
    }
  }
</style>
