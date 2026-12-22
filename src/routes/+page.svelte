<script lang="ts">
  import DataFlow from '$lib/DataFlow.svelte';
  import { formatBytes, formatEpochDate } from '$lib/format';
  import type { PageProps } from './$types';

  const { data }: PageProps = $props();
  const dump = $derived(data.dump);
</script>

<svelte:head>
  <title>Free Flight Database</title>
  <meta
    name="description"
    content="A free, open database of paragliding flights. Upload yours, browse everyone's, or download them all."
  />
</svelte:head>

<h1 class="mt-4">Free Flight Database</h1>

<p class="max-w-prose text-2xl text-gray-600 my-16">
  A free, open database of paragliding flights. Upload yours, browse everyone's.
</p>

<div class="mb-16">
  <DataFlow />
</div>

<div class="grid gap-4 sm:grid-cols-2">
  <a class="rounded-lg border border-gray-300 p-5 hover:border-blue-600" href="/browse">
    <h2 class="font-semibold text-xl text-blue-600">Browse flights &rarr;</h2>
    <p class="text-gray-500">Search by pilot, date, and glider.</p>
  </a>
  <a class="rounded-lg border border-gray-300 p-5 hover:border-blue-600" href="/upload">
    <h2 class="font-semibold text-xl text-blue-600">Upload flights &rarr;</h2>
    <p class="text-gray-500">Add one or many IGC files to the public database.</p>
  </a>
  {#if dump}
    <a class="rounded-lg border border-gray-300 p-5 hover:border-blue-600 sm:col-span-2" href="/download">
      <h2 class="font-semibold text-xl text-blue-600">Download everything &darr;</h2>
      <p class="text-gray-500">
        {dump.flight_count.toLocaleString('en')} flights in one zip, {formatBytes(dump.size_bytes)} ({formatBytes(
          dump.uncompressed_bytes,
        )} uncompressed). Last updated on {formatEpochDate(dump.created_at)}.
      </p>
    </a>
  {/if}
</div>
