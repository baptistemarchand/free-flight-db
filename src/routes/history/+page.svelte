<script lang="ts">
  import type { PageProps } from './$types';

  const { data }: PageProps = $props();

  const LABELS = {
    FLIGHT_UPLOAD: 'Upload',
    FLIGHT_REPORT: 'Report',
    FLIGHT_DELETE: 'Deletion by owner',
    ACCOUNT_DELETE: 'Account deleted',
  } as const;

  /** UTC, to the second: the server's clock, the same for every reader. */
  const formatTime = (s: number) => new Date(s * 1000).toISOString().replace('T', ' ').slice(0, 19);
</script>

<svelte:head>
  <title>History - Free Flight Database</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<h1 class="mb-2">History</h1>
<p class="mb-4 text-sm text-gray-500">
  Up to the latest {data.limit.toLocaleString('en')} uploads, reports and deletions, newest first. Times are UTC. A deleted
  flight's own entries are removed with it.
</p>

{#if data.entries.length === 0}
  <p class="text-gray-500">Nothing yet.</p>
{:else}
  <div class="overflow-x-auto">
    <table class="w-full rounded-lg border border-gray-200 [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
      <thead class="bg-gray-50 text-sm">
        <tr class="[&_th]:border-b [&_th]:border-gray-200 [&_th]:p-2 [&_th]:text-left">
          <th>Time</th>
          <th>Action</th>
          <th>Flight</th>
        </tr>
      </thead>
      <tbody class="[&_td]:border-b [&_td]:border-gray-100 [&_td]:p-2">
        {#each data.entries as e, i (i)}
          <tr class="hover:bg-blue-50">
            <td class="font-mono text-sm">{formatTime(e.created_at)}</td>
            <td>{LABELS[e.action_type]}</td>
            <td>
              {#if e.action_type === 'FLIGHT_UPLOAD' || e.action_type === 'FLIGHT_REPORT'}
                <a class="font-mono" href={`/flight/${e.data.flight_id}`}>{e.data.flight_id}</a>
              {:else if e.action_type === 'FLIGHT_DELETE'}
                {e.data.count} flight{e.data.count === 1 ? '' : 's'}
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
