import { ChatView } from "@/components/ChatView";

export const metadata = { title: "Chat" };

export default async function ChatSessionPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return <ChatView sessionId={sessionId} />;
}
