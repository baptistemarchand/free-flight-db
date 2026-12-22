<script lang="ts">
  import { page } from '$app/state';

  const notFound = $derived(page.status === 404);
  // SvelteKit's own message for an unknown URL is just "Not Found".
  const message = $derived(
    page.error?.message && page.error.message !== 'Not Found' ? page.error.message : "This page doesn't exist",
  );
</script>

<svelte:head>
  <title>{notFound ? 'Not found' : 'Error'} - Free Flight Database</title>
</svelte:head>

<h1 class="mb-4">{notFound ? message : 'Something went wrong'}</h1>
<p class="max-w-prose leading-relaxed text-gray-700">
  {#if notFound}
    The link may be wrong, or what it pointed to was removed.
  {:else}
    {page.error?.message ?? 'Unexpected error'} (error {page.status}). Please try again in a few minutes.
  {/if}
</p>
<p class="mt-6 flex flex-wrap gap-x-6 gap-y-2">
  <a class="hover:underline" href="/browse">Browse flights</a>
  <a class="hover:underline" href="/">Go to the home page</a>
</p>
