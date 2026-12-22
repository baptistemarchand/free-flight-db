<script lang="ts">
  import { formatBytes, formatEpochDate } from '$lib/format';
  import { IGCZ_BIN, IGCZ_DOWNLOADS, IGCZ_INSTALL } from '$lib/igcz';
  import type { PageProps } from './$types';

  const { data }: PageProps = $props();
  const dump = $derived(data.dump);
  const zip = $derived(dump?.url.split('/').pop());
</script>

<svelte:head>
  <title>Download - Free Flight Database</title>
</svelte:head>

<h1 class="mb-4">Download</h1>

{#if dump}
  <div class="my-10 flex justify-center">
    <a class="rounded-lg border border-gray-300 bg-white px-8 py-6 text-center hover:border-blue-600" href={dump.url}>
      <span class="block text-2xl font-semibold text-blue-600">{zip}</span>
      <span class="mt-1 block text-xs text-gray-500">
        {dump.flight_count.toLocaleString('en')} flights · {formatBytes(dump.size_bytes)} · {formatBytes(
          dump.uncompressed_bytes,
        )} uncompressed
      </span>
    </a>
  </div>

  <p class="my-4 leading-relaxed">
    Last updated on {formatEpochDate(dump.created_at)}. For newer flights, use the
    <a class="text-blue-600 hover:underline" href="/api">API</a>.
  </p>

  <p class="my-4 leading-relaxed">
    The zip contains a <code class="font-mono">flights.csv</code> with metadata.
  </p>

  <p class="my-4 leading-relaxed">
    Flights are stored in <a class="text-blue-600 hover:underline" href="https://github.com/baptistemarchand/igcz"
      >IGCZ</a
    >, a compact format.
  </p>

  <pre class="my-5 overflow-x-auto rounded-lg border border-gray-200 bg-gray-50 p-5"><code
      class="font-mono text-sm whitespace-pre"
      >{`unzip ${zip} -d open-igc-database
igcz decode open-igc-database/flights igc`}</code
    ></pre>
{:else}
  <p class="my-4 leading-relaxed">
    There is no zip to download right now. You can still get the flights one by one with the
    <a class="text-blue-600 hover:underline" href="/api">API</a>.
  </p>
{/if}
