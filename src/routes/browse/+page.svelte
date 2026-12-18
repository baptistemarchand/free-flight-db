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
  <title>Browse flights — Free Flight Database</title>
</svelte:head>

<h1 class="mb-5">Browse flights</h1>

<form method="GET" class="mb-4 flex flex-wrap items-end gap-3 rounded-lg border border-gray-200 p-4">
  <label class="flex flex-col gap-1 text-xs text-gray-500">
    Pilot <input class="rounded-md border border-gray-300 p-1.5" name="pilot" bind:value={pilot} placeholder="name" />
  </label>
  <label class="flex flex-col gap-1 text-xs text-gray-500">
    Glider <input
      class="rounded-md border border-gray-300 p-1.5"
      name="glider"
      bind:value={glider}
      placeholder="model"
    />
  </label>
  <label class="flex flex-col gap-1 text-xs text-gray-500">
    From <input class="rounded-md border border-gray-300 p-1.5" type="date" name="from" bind:value={from} />
  </label>
  <label class="flex flex-col gap-1 text-xs text-gray-500">
    To <input class="rounded-md border border-gray-300 p-1.5" type="date" name="to" bind:value={to} />
  </label>
  <input type="hidden" name="sort" value={data.sort} />
  <input type="hidden" name="dir" value={data.dir} />
  <button
    class="rounded-md bg-blue-600 px-4 py-1.5 text-white disabled:cursor-not-allowed disabled:bg-blue-300"
    type="submit"
    disabled={!hasFilter}>Search</button
  >
  <button class="self-center text-sm text-gray-500" type="button" onclick={clearFilters}>Clear</button>
  <AreaPicker
    bind:mode={areaMode}
    bind:lat={areaLat}
    bind:lon={areaLon}
    bind:radius={areaRadius}
    bind:open={areaOpen}
  />
</form>

<p class="text-sm text-gray-500">
  {data.total} flight{data.total === 1 ? '' : 's'}{#if areaSummary}&ensp;·&ensp;{areaSummary}{/if}
</p>

{#if data.flights.length === 0}
  <p>No flights match. <a href="/upload">Upload the first one?</a></p>
{:else}
  <div class="overflow-x-auto">
    <table class="w-full rounded-lg border border-gray-200 [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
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
          <th></th>
        </tr>
      </thead>
      <tbody class="[&_td]:border-b [&_td]:border-gray-100 [&_td]:p-2">
        {#each data.flights as f (f.id)}
          <tr class="hover:bg-blue-50">
            <td>{f.flight_date}</td>
            <td class="whitespace-normal!">{f.pilot_name ?? '—'}</td>
            <td class="whitespace-normal!">{f.glider_model ? `${f.glider_brand} ${f.glider_model}` : '—'}</td>
            <td class="text-right">{formatDuration(f.duration_s)}</td>
            <td class="text-right">{f.max_altitude != null ? `${f.max_altitude} m` : '—'}</td>
            <td class="text-right">
              {#if f.route_xcontest}
                <span class="rounded px-1.5 py-0.5 {routeClass(f.route_xcontest)}" title={formatRoute(f.route_xcontest)}
                  >{formatDistance(f.distance_xcontest)}</span
                >
              {:else}
                {formatDistance(f.distance_xcontest)}
              {/if}
            </td>
            <td class="text-right">{formatSpeed(f.speed_xcontest)}</td>
            <td class="text-right">{formatScore(f.score_xcontest)}</td>
            <td><a href={`/flight/${f.id}`}>view</a></td>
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
