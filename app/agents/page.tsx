// THE AGENT DESK MOVED ONTO MY BOARDS (Jon, 2026-12-11: "the agent desk and my board should combine"). Its tasks,
// statuses, feed and the agent list are the Agents board on /boards (components/AgentDeskView inside components/Boards),
// still owner only (read-everything sees it, view only). Old links and bookmarks land there; ?view=feed keeps the Feed.
import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

export default function AgentsPage({ searchParams }: { searchParams?: { view?: string } }) {
  redirect(searchParams?.view === 'feed' ? '/boards?b=agents&view=feed' : '/boards?b=agents')
}
