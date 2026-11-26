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

/**
 * The scheduled-jobs account (and its role) of a forum space: the montada_jobs plugin signs in as
 * it to publish scheduled posts and lift suspensions that ended.
 */
export function jobsAccount(space: string): string {
	return `${space}_jobs`;
}

/**
 * Whether `user` is one of the forum's service accounts (the follow-alert bot, `<space>_notifier`,
 * and the scheduled-jobs bot, `<space>_jobs`): a machine, never shown as a member (no rank, no
 * profile link: notices and log entries it writes name the forum instead).
 */
export function isServiceAccount(user: string, space: string): boolean {
	return user === notifierAccount(space) || user === jobsAccount(space);
}
