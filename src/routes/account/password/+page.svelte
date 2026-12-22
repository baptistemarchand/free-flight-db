<script lang="ts">
  import { enhance } from '$app/forms';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
</script>

<svelte:head>
  <title>Choose a password - Free Flight Database</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<h1 class="mb-4">Choose a password</h1>

{#if data.email}
  <form method="POST" class="max-w-sm space-y-4" use:enhance>
    <label class="block">
      <span class="mb-1 block text-sm text-gray-700">Email</span>
      <!-- Read-only, and there for password managers to save the right user name. -->
      <input
        class="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-gray-600"
        type="email"
        autocomplete="username"
        readonly
        value={data.email}
      />
    </label>
    <label class="block">
      <span class="mb-1 block text-sm text-gray-700">Password, at least 10 characters</span>
      <input
        class="w-full rounded-lg border border-gray-300 bg-white px-3 py-2"
        type="password"
        name="password"
        autocomplete="new-password"
        minlength="10"
        maxlength="200"
        required
      />
    </label>
    {#if form?.error}<p class="text-sm text-red-600" role="alert">{form.error}</p>{/if}
    <button class="rounded-lg bg-blue-600 px-5 py-2 text-white">Save and sign in</button>
  </form>
{:else}
  <p class="max-w-prose text-gray-700" role="alert">
    This link has expired or was already used.
    <a class="text-blue-600 hover:underline" href="/account/link">Ask for a new one</a>, or
    <a class="text-blue-600 hover:underline" href="/account">sign in</a>.
  </p>
{/if}
