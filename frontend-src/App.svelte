<script>
  import Router from "svelte-spa-router";
  import Main from "./Main.svelte";

  const routes = {
    "*": Main,
  };
</script>

<Router {routes} />
