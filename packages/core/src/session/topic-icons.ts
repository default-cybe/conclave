/**
 * The topic icons a title call may pick (session meta.icon, session/prompt.ts
 * parseTitleReply). The web app, Android and iOS map each name to an icon of
 * their own; a name they do not know shows none. No imports: the web app reads it.
 */
export const TOPIC_ICONS = ['code', 'terminal', 'bug', 'shield', 'file-text', 'table', 'image', 'video', 'music', 'gift', 'calendar', 'mail', 'money', 'home-server', 'globe', 'book', 'graduation', 'briefcase', 'message', 'wrench', 'chart', 'map', 'cpu', 'sparkles'] as const;
export type TopicIcon = (typeof TOPIC_ICONS)[number];
