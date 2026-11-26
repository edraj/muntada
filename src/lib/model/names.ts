export function roleName(
	space: string,
	r: 'branding' | 'public' | 'member' | 'moderator' | 'admin'
): string {
	return `${space}_${r}`;
}

export function threadSchemaName(postTypeKey: string): string {
	return `thread_${postTypeKey}`;
}

/** The follow-alert bot account (and its role) of a forum space. */
export function notifierAccount(space: string): string {
	return `${space}_notifier`;
}
