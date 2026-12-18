<script lang="ts">
  import { SUSPICIOUS, SUSPICIOUS_LABELS, type SuspiciousReason } from '$lib/suspicious';
  import { formatDuration } from '$lib/format';
  import type { PageProps } from './$types';

  const { data }: PageProps = $props();

  const REASONS = Object.keys(SUSPICIOUS) as SuspiciousReason[];
  const reasonsOf = (flags: number | null) => REASONS.filter((k) => (flags ?? 0) & SUSPICIOUS[k]);

  const counts = $derived(
    REASONS.map((k) => ({ k, n: data.flights.filter((f) => (f.suspicious ?? 0) & SUSPICIOUS[k]).length })),
  );

  const reported = $derived(data.flights.filter((f) => f.suspicious_report_count != null));

  /** A reason bit, or 'REPORTED' for flights visitors reported, most reports first. */
  let only: SuspiciousReason | 'REPORTED' | null = $state(null);
  const shown = $derived(
    only === 'REPORTED'
      ? reported.toSorted((a, b) => b.suspicious_report_count! - a.suspicious_report_count!)
      : only
        ? data.flights.filter((f) => (f.suspicious ?? 0) & SUSPICIOUS[only as SuspiciousReason])
        : data.flights,
  );
</script>

<svelte:head>
  <title>Suspicious flights · Free Flight Database</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<h1 class="mb-2">Suspicious flights</h1>
<p class="mb-4 text-sm text-gray-500">
  {data.flights.length.toLocaleString('en')} flagged or reported flights. Flagged ones are hidden from /browse and /stats;
  a visitor report alone hides nothing. Hover a reason for its meaning.
</p>

<div class="mb-4 flex flex-wrap gap-2 text-sm">
  <button
    class="rounded-full border px-3 py-1 {only === null ? 'border-blue-600 bg-blue-50' : 'border-gray-300'}"
    onclick={() => (only = null)}>All {data.flights.length}</button
  >
  {#each counts as { k, n } (k)}
    {#if n > 0}
      <button
        class="rounded-full border px-3 py-1 {only === k ? 'border-blue-600 bg-blue-50' : 'border-gray-300'}"
        title={SUSPICIOUS_LABELS[k]}
        onclick={() => (only = k)}>{k} {n}</button
      >
    {/if}
  {/each}
  {#if reported.length > 0}
    <button
      class="rounded-full border px-3 py-1 {only === 'REPORTED' ? 'border-blue-600 bg-blue-50' : 'border-gray-300'}"
      title="Reported by visitors from the flight page, most reports first"
      onclick={() => (only = 'REPORTED')}>REPORTED {reported.length}</button
    >
  {/if}
</div>

{#if shown.length === 0}
  <p class="text-gray-500">No suspicious flights.</p>
{:else}
  <div class="overflow-x-auto">
    <table class="w-full rounded-lg border border-gray-200 [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
      <thead class="bg-gray-50 text-sm">
        <tr class="[&_th]:border-b [&_th]:border-gray-200 [&_th]:p-2 [&_th]:text-left">
          <th>Date</th>
          <th>Pilot</th>
          <th>Glider</th>
          <th class="text-right!">Duration</th>
          <th class="text-right!">Max alt</th>
          <th>Reasons</th>
          <th class="text-right!" title="Visitor reports">Reports</th>
          <th></th>
        </tr>
      </thead>
      <tbody class="[&_td]:border-b [&_td]:border-gray-100 [&_td]:p-2">
        {#each shown as f (f.id)}
          <tr class="hover:bg-blue-50">
            <td>{f.flight_date}</td>
            <td class="whitespace-normal!">{f.pilot_name ?? '—'}</td>
            <td class="whitespace-normal!">{f.glider_type ?? '—'}</td>
            <td class="text-right">{formatDuration(f.duration_s)}</td>
            <td class="text-right">{f.max_altitude != null ? `${f.max_altitude} m` : '—'}</td>
            <td class="whitespace-normal! text-xs">
              {#each reasonsOf(f.suspicious) as k (k)}
                <span class="mr-1 inline-block rounded bg-amber-100 px-1.5 py-0.5" title={SUSPICIOUS_LABELS[k]}
                  >{k}</span
                >
              {/each}
            </td>
            <td class="text-right">{f.suspicious_report_count ?? ''}</td>
            <td><a href={`/flight/${f.id}`}>view</a></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
