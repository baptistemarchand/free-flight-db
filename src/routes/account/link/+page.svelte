<script lang="ts">
  import { enhance } from '$app/forms';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const title = $derived(data.reset ? 'Forgotten password' : 'Create an account');
  let busy = $state(false);
</script>

<svelte:head>
  <title>{title} - Free Flight Database</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<h1 class="mb-4">{title}</h1>

{#if form?.sentTo}
  <p class="max-w-prose leading-relaxed text-gray-700" role="status">
    We sent a link to <strong>{form.sentTo}</strong>. Open it within an hour to choose your password. If it doesn't
    arrive, look in your spam folder.
  </p>
{:else}
  <p class="max-w-prose leading-relaxed text-gray-700">
    We'll email you a link to choose {data.reset ? 'a new' : 'your'} password.
  </p>
  <form
    method="POST"
    class="mt-6 max-w-sm space-y-4"
    use:enhance={() => {
      busy = true;
      return async ({ update }) => {
        await update({ reset: false });
        busy = false;
      };
    }}
  >
    <label class="block">
      <span class="mb-1 block text-sm text-gray-700">Email</span>
      <input
        class="w-full rounded-lg border border-gray-300 bg-white px-3 py-2"
        type="email"
        name="email"
        autocomplete="email"
        required
        value={form?.email ?? ''}
      />
    </label>
    {#if form?.error}<p class="text-sm text-red-600" role="alert">{form.error}</p>{/if}
    <button class="rounded-lg bg-blue-600 px-5 py-2 text-white disabled:opacity-50" disabled={busy}>
      {busy ? 'Sending…' : 'Send the link'}
    </button>
  </form>
{/if}
<p class="mt-6 text-sm"><a class="text-blue-600 hover:underline" href="/account">Back to sign in</a></p>
