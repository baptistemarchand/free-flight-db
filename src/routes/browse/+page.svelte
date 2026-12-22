<script lang="ts">
  import { goto } from '$app/navigation';
  import AreaPicker from '$lib/AreaPicker.svelte';
  import { areaParams, DEFAULT_RADIUS_KM, type AreaMode } from '$lib/area';
  import { CELL_KM } from '$lib/grid';
  import { formatDistance, formatDuration, formatScore, formatSpeed } from '$lib/format';
  import type { SortKey } from '$lib/db';
  import { formatRoute, routeClass } from '$lib/xc-route';
  import type { PageProps } from './$types';

  const { data }: PageProps = $props();

  const totalPages = $derived(Math.max(1, Math.ceil(data.total / data.pageSize)));

  let pilot = $state(data.filters.pilot ?? '');
  let glider = $state(data.filters.glider ?? '');
  let from = $state(data.filters.from ?? '');
  let to = $state(data.filters.to ?? '');
  let areaMode: AreaMode = $state(data.filters.area?.mode ?? 'takeoff');
  let areaLat = $state(data.filters.area?.lat.toFixed(5) ?? '');
  let areaLon = $state(data.filters.area?.lon.toFixed(5) ?? '');
  let areaRadius: number | null = $state(
    data.filters.area && data.filters.area.mode !== 'through' ? data.filters.area.radiusKm : DEFAULT_RADIUS_KM,
  );
  let areaOpen = $state(data.filters.area != null);

  const hasFilter = $derived(
    pilot.trim() !== '' ||
      glider.trim() !== '' ||
      from !== '' ||
      to !== '' ||
      (areaLat.trim() !== '' && areaLon.trim() !== ''),
  );

  /** Unlike `hasFilter`, about the results shown, not what is typed in the form. */
  const hasAppliedFilter = $derived(Object.values(data.filters).some(Boolean));

  const areaSummary = $derived.by(() => {
    const a = data.filters.area;
    if (!a) return null;
    const at = `${a.lat.toFixed(4)}, ${a.lon.toFixed(4)}`;
    if (a.mode === 'through') return `Passing through the ${CELL_KM} km square at ${at}`;
    const what = a.mode === 'takeoff' ? 'Taking off' : 'Landing';
    return `${what} within ${a.radiusKm} km of ${at}`;
  });

  function clearFilters() {
    pilot = '';
    glider = '';
    from = '';
    to = '';
    areaLat = '';
    areaLon = '';
    areaRadius = DEFAULT_RADIUS_KM;
    goto('/browse');
  }

  /** Build a URL preserving current filters but overriding some params. */
  function link(overrides: Record<string, string | number>): string {
    const p = new URLSearchParams();
    if (data.filters.pilot) p.set('pilot', data.filters.pilot);
    if (data.filters.glider) p.set('glider', data.filters.glider);
    if (data.filters.from) p.set('from', data.filters.from);
    if (data.filters.to) p.set('to', data.filters.to);
    if (data.filters.area) for (const [k, v] of Object.entries(areaParams(data.filters.area))) p.set(k, v);
    p.set('sort', data.sort);
    p.set('dir', data.dir);
    p.set('page', String(data.page));
    for (const [k, v] of Object.entries(overrides)) p.set(k, String(v));
    return `?${p.toString()}`;
  }

  function sortLink(key: SortKey) {
    const dir = data.sort === key && data.dir === 'desc' ? 'asc' : 'desc';
    return link({ sort: key, dir, page: 1 });
  }

  function sortArrow(key: string) {
    if (data.sort !== key) return '';
    return data.dir === 'desc' ? ' ▼' : ' ▲';
  }
</script>

<svelte:head>
  <title>Browse flights - Free Flight Database</title>
</svelte:head>

<h1 class="mb-5">Browse flights</h1>

<form
  method="GET"
  class="mb-4 grid grid-cols-2 items-end gap-3 rounded-lg sm:flex sm:flex-wrap border border-gray-200 p-4"
>
  <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500">
    Pilot <input
      class="w-full min-w-0 rounded-md border border-gray-300 p-1.5"
      name="pilot"
      bind:value={pilot}
      placeholder="name"
    />
  </label>
  <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500">
    Glider <input
      class="w-full min-w-0 rounded-md border border-gray-300 p-1.5"
      name="glider"
      bind:value={glider}
      placeholder="model"
    />
  </label>
  <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500">
    From <input
      class="w-full min-w-0 rounded-md border border-gray-300 p-1.5"
      type="date"
      name="from"
      bind:value={from}
    />
  </label>
  <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500">
    To <input class="w-full min-w-0 rounded-md border border-gray-300 p-1.5" type="date" name="to" bind:value={to} />
  </label>
  <input type="hidden" name="sort" value={data.sort} />
  <input type="hidden" name="dir" value={data.dir} />
  <div class="col-span-2 flex items-center gap-3">
    <button
      class="rounded-md bg-blue-600 px-4 py-1.5 text-white disabled:cursor-not-allowed disabled:bg-blue-300"
      type="submit"
      disabled={!hasFilter}>Search</button
    >
    <button class="text-sm text-gray-500 hover:underline" type="button" onclick={clearFilters}>Clear</button>
  </div>
  <AreaPicker
    bind:mode={areaMode}
    bind:lat={areaLat}
    bind:lon={areaLon}
    bind:radius={areaRadius}
    bind:open={areaOpen}
  />
</form>

<p class="mb-2 text-sm text-gray-500">
  {data.total} flight{data.total === 1 ? '' : 's'}{#if areaSummary}&ensp;·&ensp;{areaSummary}{/if}
</p>

{#if data.flights.length === 0}
  <p>
    No flights match.
    {#if hasAppliedFilter}
      <a
        class="hover:underline"
        href="/browse"
        onclick={(e) => {
          e.preventDefault();
          clearFilters();
        }}>Clear the filters</a
      >
    {:else}
      <a class="hover:underline" href="/upload">Upload the first one?</a>
    {/if}
  </p>
{:else}
  <div class="overflow-x-auto">
    <table
      class="flight-table row-link w-full rounded-lg border border-gray-200 [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap"
    >
      <thead class="bg-gray-50 text-sm [&_a]:text-gray-800">
        <tr class="[&_th]:border-b [&_th]:border-gray-200 [&_th]:p-2 [&_th]:text-left">
          <th><a href={sortLink('date')}>Date{sortArrow('date')}</a></th>
          <th>Pilot</th>
          <th>Glider</th>
          <th class="text-right!"><a href={sortLink('duration')}>Duration{sortArrow('duration')}</a></th>
          <th class="text-right!"><a href={sortLink('altitude')}>Max alt{sortArrow('altitude')}</a></th>
          <th class="text-right!"><a href={sortLink('distance')}>Distance{sortArrow('distance')}</a></th>
          <th class="text-right!"><a href={sortLink('speed')}>Avg speed{sortArrow('speed')}</a></th>
          <th class="text-right!"><a href={sortLink('xcontest')}>Score{sortArrow('xcontest')}</a></th>
        </tr>
      </thead>
      <tbody class="[&_td]:border-b [&_td]:border-gray-100 [&_td]:p-2">
        {#each data.flights as f (f.id)}
          <tr class="hover:bg-blue-50">
            <td class="date"><a class="hover:underline" href={`/flight/${f.id}`}>{f.flight_date}</a></td>
            <td class="pilot whitespace-normal!">{f.pilot_name ?? '—'}</td>
            <td class="glider whitespace-normal!">{f.glider_model ? `${f.glider_brand} ${f.glider_model}` : '—'}</td>
            <td class="duration text-right">{formatDuration(f.duration_s)}</td>
            <td class="altitude text-right">{f.max_altitude != null ? `${f.max_altitude} m` : '—'}</td>
            <td class="distance text-right">
              {#if f.route_xcontest}
                <span class="rounded px-1.5 py-0.5 {routeClass(f.route_xcontest)}" title={formatRoute(f.route_xcontest)}
                  >{formatDistance(f.distance_xcontest)}</span
                >
              {:else}
                {formatDistance(f.distance_xcontest)}
              {/if}
            </td>
            <td class="speed text-right">{formatSpeed(f.speed_xcontest)}</td>
            <td class="score text-right">{formatScore(f.score_xcontest)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>

  {#if totalPages > 1}
    <nav class="mt-4 flex items-center gap-4 text-gray-500">
      {#if data.page > 1}<a href={link({ page: data.page - 1 })}>← Prev</a>{/if}
      <span>Page {data.page} of {totalPages}</span>
      {#if data.page < totalPages}<a href={link({ page: data.page + 1 })}>Next →</a>{/if}
    </nav>
  {/if}
{/if}

<style>
  @media (width < 40rem) {
    tbody tr {
      grid-template-areas:
        'date duration distance'
        'pilot altitude speed'
        'glider glider score';
    }
    .date {
      grid-area: date;
    }
    .pilot {
      grid-area: pilot;
    }
    .glider {
      grid-area: glider;
    }
    .duration {
      grid-area: duration;
    }
    .altitude {
      grid-area: altitude;
    }
    .distance {
      grid-area: distance;
    }
    .speed {
      grid-area: speed;
    }
    .score {
      grid-area: score;
    }
    /* The header keeps only its sort links. */
    thead tr {
      display: flex;
      flex-wrap: wrap;
      gap: 0 0.9rem;
      padding: 0.4rem 0.75rem;
      border-bottom: 1px solid var(--color-gray-200);
    }
    thead tr::before {
      content: 'Sort by';
      padding: 0.25rem 0;
      color: var(--color-gray-500);
    }
    thead th {
      padding: 0.25rem 0;
      border: 0;
    }
    thead th:not(:has(a)) {
      display: none;
    }
  }
</style>
