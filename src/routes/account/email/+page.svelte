<script lang="ts">
  import { enhance } from '$app/forms';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
</script>

<svelte:head>
  <title>Confirm your address - Free Flight Database</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<h1 class="mb-4">Confirm your address</h1>

{#if form?.error}<p class="mb-4 text-sm text-red-600" role="alert">{form.error}</p>{/if}
{#if data.email}
  <p class="mb-6 max-w-prose text-gray-700">Your account will use <strong>{data.email}</strong> from now on.</p>
  <form method="POST" use:enhance>
    <button class="rounded-lg bg-blue-600 px-5 py-2 text-white">Confirm</button>
  </form>
{:else if !data.signedIn}
  <p class="max-w-prose text-gray-700">
    <a class="text-blue-600 hover:underline" href="/account">Sign in</a> with your current address in this browser, then open
    the link again.
  </p>
{:else if !form?.error}
  <p class="max-w-prose text-gray-700">
    This link has expired, was already used, or belongs to another account. You can ask for a new one on
    <a class="text-blue-600 hover:underline" href="/account">your account</a>.
  </p>
{/if}
