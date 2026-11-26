<!-- Following: the member's followed threads, and the threads of the categories and tags they
     follow, with those categories and tags (round 2) and their saved searches (round 3) above
     the list. -->
<script lang="ts">
	import FollowedTopicsPanel from '$lib/components/forum/FollowedTopicsPanel.svelte';
	import SearchAlertsPanel from '$lib/components/forum/SearchAlertsPanel.svelte';
	import ListPage from '$lib/components/lists/ListPage.svelte';
</script>

<ListPage list="following"><FollowedTopicsPanel /><SearchAlertsPanel /></ListPage>
