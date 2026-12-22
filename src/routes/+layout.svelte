<script lang="ts">
  import '../app.css';
  import { page } from '$app/state';
  import favicon from '$lib/assets/favicon.svg';
  import logo from '$lib/assets/logo.svg';

  const { children } = $props();

  const links = [
    { href: '/browse', label: 'Browse' },
    { href: '/stats', label: 'Stats' },
    { href: '/upload', label: 'Upload' },
    { href: '/download', label: 'Download' },
    { href: '/api', label: 'API' },
    { href: '/faq', label: 'FAQ' },
    { href: '/account', label: 'Account' },
  ];
</script>

<svelte:head>
  <link rel="icon" href={favicon} />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
</svelte:head>

<header>
  <nav>
    <a class="brand" href="/"><img src={logo} alt="" width="28" height="28" />Free Flight Database</a>
    <div class="links">
      {#each links as l (l.href)}
        <a href={l.href} class:account={l.href === '/account'} class:active={page.url.pathname.startsWith(l.href)}
          >{l.label}</a
        >
      {/each}
    </div>
  </nav>
</header>

<main>
  {@render children()}
</main>

<footer>
  <div>
    <a href="/privacy">Privacy</a>
    <a href="https://github.com/baptistemarchand/free-flight-db">GitHub</a>
    <a href="mailto:privacy@free-flight-db.org">Contact</a>
  </div>
</footer>

<style>
  :global(html) {
    scrollbar-gutter: stable;
  }
  :global(body) {
    margin: 0;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    font-family:
      system-ui,
      -apple-system,
      Segoe UI,
      Roboto,
      sans-serif;
    color: #1a1a1a;
    background: #fafafa;
    line-height: 1.5;
  }
  :global(*) {
    box-sizing: border-box;
  }
  header {
    border-bottom: 1px solid #e5e5e5;
    background: #fff;
  }
  nav {
    max-width: 900px;
    margin: 0 auto;
    padding: 0.75rem 1rem;
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    align-items: center;
    justify-content: space-between;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-weight: 700;
    text-decoration: none;
    color: #1a1a1a;
  }
  .links {
    display: flex;
    gap: 1rem;
  }
  .links a {
    text-decoration: none;
    color: #555;
  }
  .links a.active {
    color: #0064c8;
    font-weight: 600;
  }
  main {
    flex: 1;
    width: 100%;
    max-width: 900px;
    margin: 0 auto;
    padding: 1.5rem 1rem 3rem;
  }
  footer {
    border-top: 1px solid #e5e5e5;
  }
  footer div {
    max-width: 900px;
    margin: 0 auto;
    padding: 1rem;
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1.5rem;
    font-size: 0.875rem;
  }
  footer a {
    color: #555;
    text-decoration: none;
  }
  footer a:hover {
    text-decoration: underline;
  }
  /* The links don't fit on one line: Account moves up next to the brand, the others go below. */
  @media (width < 44rem) {
    nav {
      justify-content: flex-start;
      gap: 0.25rem 2.6vw;
      padding-bottom: 0.4rem;
    }
    nav::after {
      content: '';
      order: 1;
      flex-basis: 100%;
    }
    .links {
      display: contents;
    }
    .links a {
      order: 2;
      padding: 0.3rem 0;
      font-size: clamp(0.8rem, 3.8vw, 0.9rem);
    }
    .links a.account {
      order: 0;
      margin-left: auto;
    }
  }
</style>
