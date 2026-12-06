"use client";

import { useState, useEffect, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import CompetitionFeed, { type Competition } from "@/components/CompetitionFeed";
import { formatPBValue, pbTypeLabel } from "@/lib/data/personal-bests";
import VoiceNoteRecorder from "@/components/VoiceNoteRecorder";
import VoiceNotePlayer from "@/components/VoiceNotePlayer";
import { ReactionButtons, ReactionBadge } from "@/components/MessageReactions";
import AthletePageHeading from "@/components/AthletePageHeading";
import LeaderboardsView from "@/components/LeaderboardsView";
import { DEFAULT_BRANDING, type ResolvedBranding } from "@/types/branding";

async function uploadAthleteAudio(token: string, blob: Blob): Promise<{ path: string }> {
  const form = new FormData();
  form.append("token", token);
  form.append("audio", blob, "voice-note.webm");
  const res = await fetch("/api/athlete-link/chat-audio", { method: "POST", body: form });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not upload voice note");
  return data;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) +
    " " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export default function AthleteCommunityPage() {
  const params = useParams();
  const router = useRouter();
  const token = params?.token as string;

  const [tab, setTab] = useState<"announcements" | "pbs" | "chat" | "coach" | "comps" | "leaderboards">("announcements");
  const tabStripRef = useRef<HTMLDivElement>(null);
  // Keep the open tab visible in the sideways-scrolling strip.
  useEffect(() => {
    const strip = tabStripRef.current;
    const active = strip?.querySelector<HTMLElement>('[data-active="true"]');
    if (strip && active) strip.scrollTo({ left: active.offsetLeft - 24, behavior: "smooth" });
  }, [tab]);
  const [leaderboards, setLeaderboards] = useState<{ enabled: boolean; boards: any[]; bands: any[]; squads?: any[]; me?: any; branding?: ResolvedBranding } | null>(null);
  const [dmMessages, setDmMessages] = useState<any[]>([]);
  const [dmInput, setDmInput] = useState("");
  const [dmSending, setDmSending] = useState(false);
  const [dmLoading, setDmLoading] = useState(true);
  // Coach messages switched off for this athlete (0121) - hide the tab.
  const [dmDisabled, setDmDisabled] = useState(false);
  const dmBottomRef = useRef<HTMLDivElement>(null);
  const dmPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [pbs, setPbs] = useState<any[]>([]);
  const [pbEnabled, setPbEnabled] = useState(true);
  const [groups, setGroups] = useState<any[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [athleteId, setAthleteId] = useState("");
  const [athleteName, setAthleteName] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [chatLoading, setChatLoading] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Load announcements + PBs on mount
  useEffect(() => {
    if (!token) return;
    setLoading(true);
    const safe = (p: Promise<Response>) =>
      p.then(r => r.json()).catch((e) => ({ _fetchError: e?.message ?? "fetch failed" }));
    Promise.all([
      safe(fetch(`/api/athlete-link/announcements?token=${token}`)),
      safe(fetch(`/api/athlete-link/pbs?token=${token}`)),
      safe(fetch(`/api/athlete-link/chat?token=${token}`)),
      safe(fetch(`/api/athlete-link/competitions?token=${token}`)),
      safe(fetch(`/api/athlete-link/leaderboards?token=${token}`)),
    ])
      .then(([annData, pbData, chatData, compData, lbData]) => {
        if (compData?.competitions) setCompetitions(compData.competitions);
        if (lbData && !lbData.error) setLeaderboards(lbData);
        const errors = [annData, pbData, chatData]
          .map((d: any) => d.error || d._fetchError)
          .filter(Boolean);
        if (errors.length === 3) {
          setError("Could not load community content: " + errors[0]);
        }
        setAnnouncements(annData.announcements ?? []);
        setPbs(pbData.pbs ?? []);
        setPbEnabled(pbData.pbEnabled !== false);
        if (pbData.pbEnabled === false && tab === "pbs") setTab("announcements");
        setGroups(chatData.groups ?? []);
        setAthleteId(chatData.athleteId ?? "");
        setAthleteName(chatData.athleteName ?? "");
        if (chatData.groups?.length > 0) {
          setSelectedGroupId(chatData.groups[0].id);
          setMessages(chatData.messages ?? []);
        }
      })
      .catch((e) => setError("Could not load community content: " + (e?.message ?? "")))
      .finally(() => setLoading(false));
  }, [token]);

  // Poll for new messages when on chat tab
  useEffect(() => {
    if (tab !== "chat" || !selectedGroupId) {
      pollRef.current && clearInterval(pollRef.current);
      return;
    }

    const poll = async () => {
      try {
        const res = await fetch(`/api/athlete-link/chat?token=${token}&group_id=${selectedGroupId}`);
        const data = await res.json();
        if (data.messages) setMessages(data.messages);
      } catch {}
    };

    pollRef.current = setInterval(poll, 3000);
    return () => { pollRef.current && clearInterval(pollRef.current); };
  }, [tab, selectedGroupId, token]);

  // Direct-message thread with the coach team - loaded once on mount
  // (independent of which tab is active, since coaches can message
  // any time) then polled every 3s only while that tab is open, same
  // reasoning as the group chat poll above (athletes have no Realtime
  // auth, unlike the coach side which uses Supabase Realtime directly).
  useEffect(() => {
    if (!token) return;
    fetch(`/api/athlete-link/direct-messages?token=${token}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.disabled) {
          setDmDisabled(true);
          setTab((t) => (t === "coach" ? "announcements" : t));
        }
        if (data.messages) setDmMessages(data.messages);
      })
      .catch(() => {})
      .finally(() => setDmLoading(false));
  }, [token]);

  useEffect(() => {
    if (tab !== "coach" || dmDisabled) {
      dmPollRef.current && clearInterval(dmPollRef.current);
      return;
    }
    const poll = async () => {
      try {
        const res = await fetch(`/api/athlete-link/direct-messages?token=${token}`);
        const data = await res.json();
        if (data.messages) setDmMessages(data.messages);
      } catch {}
    };
    dmPollRef.current = setInterval(poll, 3000);
    return () => { dmPollRef.current && clearInterval(dmPollRef.current); };
  }, [tab, token, dmDisabled]);

  useEffect(() => { dmBottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [dmMessages]);

  const sendDirectMessage = async (patch: { message?: string; audio_path?: string; audio_duration_seconds?: number }) => {
    setDmSending(true);
    const optimistic = {
      id: `optimistic-${Date.now()}`,
      athlete_id: athleteId,
      sender_type: "athlete",
      sender_id: athleteId,
      sender_name: athleteName,
      body: patch.message ?? "",
      audio_path: patch.audio_path ?? null,
      audio_duration_seconds: patch.audio_duration_seconds ?? null,
      created_at: new Date().toISOString(),
    };
    setDmMessages((prev) => [...prev, optimistic]);
    try {
      const res = await fetch("/api/athlete-link/direct-messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, ...patch }),
      });
      const data = await res.json();
      if (data.message) setDmMessages((prev) => prev.map((m) => (m.id === optimistic.id ? data.message : m)));
      else throw new Error(data.error || "Could not send");
    } catch {
      setDmMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      throw new Error("send failed");
    } finally {
      setDmSending(false);
    }
  };

  // 👍/👎 on a coach's message (0117) - optimistic, rolled back on failure.
  const reactToDM = async (msg: any, reaction: "up" | "down" | null) => {
    const before = msg;
    setDmMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, reaction } : m)));
    try {
      const res = await fetch("/api/athlete-link/direct-messages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ token, messageId: msg.id, reaction }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setDmMessages((prev) => prev.map((m) => (m.id === msg.id ? before : m)));
    }
  };

  const handleSendDM = async () => {
    const text = dmInput.trim();
    if (!text || dmSending) return;
    setDmInput("");
    try { await sendDirectMessage({ message: text }); }
    catch { setDmInput(text); }
  };

  const sendDMVoiceNote = async (audioPath: string, durationSeconds: number) => {
    await sendDirectMessage({ audio_path: audioPath, audio_duration_seconds: Math.round(durationSeconds) });
  };

  // Scroll to bottom when messages change
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Load messages when group changes
  const loadGroup = async (groupId: string) => {
    setSelectedGroupId(groupId);
    setChatLoading(true);
    try {
      const res = await fetch(`/api/athlete-link/chat?token=${token}&group_id=${groupId}`);
      const data = await res.json();
      setMessages(data.messages ?? []);
    } catch {}
    finally { setChatLoading(false); }
  };

  const handleSend = async () => {
    const text = chatInput.trim();
    if (!text || !selectedGroupId || sending) return;

    setSending(true);
    setChatInput("");

    // Optimistic update
    const optimistic = {
      id: `optimistic-${Date.now()}`,
      group_id: selectedGroupId,
      sender_type: "athlete",
      sender_id: athleteId,
      sender_name: athleteName,
      body: text,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const res = await fetch("/api/athlete-link/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, group_id: selectedGroupId, message: text }),
      });
      const data = await res.json();
      if (data.message) {
        setMessages((prev) =>
          prev.map((m) => m.id === optimistic.id ? data.message : m)
        );
      }
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      setChatInput(text);
    } finally {
      setSending(false);
    }
  };

  const sendGroupVoiceNote = async (audioPath: string, durationSeconds: number) => {
    if (!selectedGroupId || sending) return;
    setSending(true);
    const optimistic = {
      id: `optimistic-${Date.now()}`,
      group_id: selectedGroupId,
      sender_type: "athlete",
      sender_id: athleteId,
      sender_name: athleteName,
      body: "",
      audio_path: audioPath,
      audio_duration_seconds: Math.round(durationSeconds),
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);
    try {
      const res = await fetch("/api/athlete-link/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, group_id: selectedGroupId, audio_path: audioPath, audio_duration_seconds: Math.round(durationSeconds) }),
      });
      const data = await res.json();
      if (data.message) setMessages((prev) => prev.map((m) => (m.id === optimistic.id ? data.message : m)));
      else throw new Error(data.error || "Could not send");
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
    } finally {
      setSending(false);
    }
  };

  const selectedGroup = groups.find((g) => g.id === selectedGroupId);

  return (
    <div style={s.page}>
      <div style={s.header}>
        <div style={s.brand}>VIS BUILD</div>
        <button style={s.backBtn} onClick={() => router.push(`/a/${token}`)}>
          Back
        </button>
      </div>

      <AthletePageHeading title="Community" />

      <div style={s.tabs} className="vb-tab-strip" ref={tabStripRef}>
        <button data-active={tab === "announcements"} style={{ ...s.tab, ...(tab === "announcements" ? s.tabActive : {}) }}
          onClick={() => setTab("announcements")}>
          Announcements ({announcements.length})
        </button>
        {pbEnabled && (
          <button data-active={tab === "pbs"} style={{ ...s.tab, ...(tab === "pbs" ? s.tabActive : {}) }}
            onClick={() => setTab("pbs")}>
            PB Feed ({pbs.length})
          </button>
        )}
        {groups.length > 0 && (
          <button data-active={tab === "chat"} style={{ ...s.tab, ...(tab === "chat" ? s.tabActive : {}) }}
            onClick={() => setTab("chat")}>
            Chat
          </button>
        )}
        {!dmDisabled && (
          <button data-active={tab === "coach"} style={{ ...s.tab, ...(tab === "coach" ? s.tabActive : {}) }}
            onClick={() => setTab("coach")}>
            Coach
          </button>
        )}
        <button data-active={tab === "comps"} style={{ ...s.tab, ...(tab === "comps" ? s.tabActive : {}) }}
          onClick={() => setTab("comps")}>
          Competitions
        </button>
        {leaderboards?.enabled && (
          <button data-active={tab === "leaderboards"} style={{ ...s.tab, ...(tab === "leaderboards" ? s.tabActive : {}) }}
            onClick={() => setTab("leaderboards")}>
            Leaderboards
          </button>
        )}
      </div>

      {error && <div style={s.errorBox}>{error}</div>}

      {loading ? (
        <div style={s.loading}>Loading...</div>
      ) : (
        <>
          {/* Announcements */}
          {tab === "announcements" && (
            <div style={s.content}>
              {announcements.length === 0 && <div style={s.empty}>No announcements yet.</div>}
              {announcements.map((ann) => (
                <div key={ann.id} style={{ ...s.annCard, ...(ann.pinned ? s.annPinned : {}) }}>
                  {ann.pinned && <div style={s.pinnedTag}>Pinned</div>}
                  <div style={s.annTitle}>{ann.title}</div>
                  <div style={s.annMeta}>
                    {ann.group ? `${ann.group.name}` : "Everyone"} · {timeAgo(ann.created_at)}
                  </div>
                  {ann.body && <div style={s.annBody}>{ann.body}</div>}
                </div>
              ))}
            </div>
          )}

          {/* PB Feed */}
          {tab === "pbs" && (
            <div style={s.content}>
              {pbs.length === 0 && (
                <div style={s.empty}>No personal bests yet. They appear here automatically when you or your teammates log new records.</div>
              )}
              {pbs.map((pb) => (
                <AthletePBCard
                  key={pb.id}
                  pb={pb}
                  token={token as string}
                  athleteId={athleteId}
                  athleteName={athleteName}
                  onPbUpdated={(updated) => setPbs((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))}
                  onPbDeleted={(pbId) => setPbs((prev) => prev.filter((p) => p.id !== pbId))}
                  s={s}
                />
              ))}
            </div>
          )}

          {/* Chat */}
          {tab === "comps" && (
        <CompetitionFeed
          competitions={competitions}
          athleteId={athleteId}
          athleteName={athleteName}
          token={token as string}
          onUpdated={setCompetitions}
        />
      )}
      {tab === "leaderboards" && (
        <div style={s.content}>
          <LeaderboardsView
            boards={leaderboards?.boards ?? []}
            bands={leaderboards?.bands ?? []}
            squads={leaderboards?.squads ?? []}
            me={leaderboards?.me ?? null}
            loading={!leaderboards}
            branding={leaderboards?.branding ?? DEFAULT_BRANDING}
          />
        </div>
      )}
      {tab === "chat" && (
            <div style={s.chatPage}>
              {/* Group selector if multiple groups */}
              {groups.length > 1 && (
                <div style={s.groupPicker}>
                  {groups.map((g: any) => (
                    <button
                      key={g.id}
                      style={{
                        ...s.groupBtn,
                        borderColor: selectedGroupId === g.id ? g.colour : "var(--line)",
                        color: selectedGroupId === g.id ? g.colour : "var(--mute)",
                        fontWeight: selectedGroupId === g.id ? 700 : 600,
                      }}
                      onClick={() => loadGroup(g.id)}
                    >
                      <span style={{ width: 8, height: 8, borderRadius: "50%", background: g.colour, display: "inline-block", marginRight: 6 }} />
                      {g.name}
                    </button>
                  ))}
                </div>
              )}

              {groups.length === 0 ? (
                <div style={{ ...s.content, paddingTop: 24 }}>
                  <div style={s.empty}>You are not in any groups yet. Your coach will add you to a group.</div>
                </div>
              ) : (
                <>
                  {selectedGroup && (
                    <div style={s.chatGroupLabel}>{selectedGroup.name}</div>
                  )}

                  {/* Messages */}
                  <div style={s.messageList}>
                    {chatLoading ? (
                      <div style={s.loading}>Loading messages...</div>
                    ) : messages.length === 0 ? (
                      <div style={s.empty}>No messages yet. Say hello!</div>
                    ) : (
                      messages.map((msg) => {
                        const isMe = msg.sender_id === athleteId && msg.sender_type === "athlete";
                        return (
                          <div key={msg.id} style={{ display: "flex", justifyContent: isMe ? "flex-end" : "flex-start", marginBottom: 8 }}>
                            <div style={{ maxWidth: "75%" }}>
                              {!isMe && (
                                <div style={s.senderName}>{msg.sender_name}</div>
                              )}
                              <div style={{ ...s.bubble, ...(isMe ? s.bubbleMe : s.bubbleThem) }}>
                                {msg.audio_path ? (
                                  <VoiceNotePlayer audioPath={msg.audio_path} durationSeconds={msg.audio_duration_seconds ?? null} token={token} isMe={isMe} />
                                ) : (
                                  msg.body
                                )}
                              </div>
                              <div style={{ ...s.msgTime, textAlign: isMe ? "right" : "left" }}>
                                {formatTime(msg.created_at)}
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={bottomRef} />
                  </div>

                  {/* Input */}
                  <div style={s.inputRow}>
                    <input
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
                      placeholder={`Message ${selectedGroup?.name ?? "group"}...`}
                      style={s.chatInput}
                      disabled={sending}
                    />
                    <VoiceNoteRecorder upload={(blob) => uploadAthleteAudio(token, blob)} onSend={sendGroupVoiceNote} disabled={sending} />
                    <button
                      style={{ ...s.sendBtn, opacity: !chatInput.trim() || sending ? 0.5 : 1 }}
                      disabled={!chatInput.trim() || sending}
                      onClick={handleSend}
                    >
                      {sending ? "..." : "Send"}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Direct thread with the coach team */}
          {tab === "coach" && !dmDisabled && (
            <div style={s.chatPage}>
              <div style={s.messageList}>
                {dmLoading ? (
                  <div style={s.loading}>Loading messages...</div>
                ) : dmMessages.length === 0 ? (
                  <div style={s.empty}>No messages yet. Say hello to your coach!</div>
                ) : (
                  dmMessages.map((msg) => {
                    const isMe = msg.sender_id === athleteId && msg.sender_type === "athlete";
                    return (
                      <div key={msg.id} style={{ display: "flex", justifyContent: isMe ? "flex-end" : "flex-start", marginBottom: 8 }}>
                        <div style={{ maxWidth: "75%" }}>
                          {!isMe && <div style={s.senderName}>{msg.sender_name}</div>}
                          <div style={{ ...s.bubble, ...(isMe ? s.bubbleMe : s.bubbleThem) }}>
                            {msg.audio_path ? (
                              <VoiceNotePlayer audioPath={msg.audio_path} durationSeconds={msg.audio_duration_seconds ?? null} token={token} isMe={isMe} />
                            ) : (
                              msg.body
                            )}
                          </div>
                          <div style={{ ...s.msgTime, display: "flex", alignItems: "center", gap: 8, justifyContent: isMe ? "flex-end" : "flex-start" }}>
                            <span>{formatTime(msg.created_at)}</span>
                            {isMe && msg.reaction && (
                              <ReactionBadge reaction={msg.reaction} by={msg.reaction_by_name} />
                            )}
                          </div>
                          {msg.sender_type === "coach" && (
                            <div style={{ marginTop: 4 }}>
                              <ReactionButtons current={msg.reaction} onReact={(r) => reactToDM(msg, r)} />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={dmBottomRef} />
              </div>

              <div style={s.inputRow}>
                <input
                  value={dmInput}
                  onChange={(e) => setDmInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSendDM(); } }}
                  placeholder="Message your coach..."
                  style={s.chatInput}
                  disabled={dmSending}
                />
                <VoiceNoteRecorder upload={(blob) => uploadAthleteAudio(token, blob)} onSend={sendDMVoiceNote} disabled={dmSending} />
                <button
                  style={{ ...s.sendBtn, opacity: !dmInput.trim() || dmSending ? 0.5 : 1 }}
                  disabled={!dmInput.trim() || dmSending}
                  onClick={handleSendDM}
                >
                  {dmSending ? "..." : "Send"}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── PB Card (athlete-side, interactive) ─────────────────────────────────────

const REACTION_EMOJIS = ["🔥", "💪", "⭐", "👏"];

function AthletePBCard({ pb, token, athleteId, athleteName, onPbUpdated, onPbDeleted, s }: {
  pb: any;
  token: string;
  athleteId: string;
  athleteName: string;
  onPbUpdated: (pb: any) => void;
  onPbDeleted: (pbId: string) => void;
  s: Record<string, React.CSSProperties>;
}) {
  const [showComments, setShowComments] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [sending, setSending] = useState(false);
  const [reacting, setReacting] = useState(false);
  const [deletingComment, setDeletingComment] = useState<string | null>(null);
  const [confirmDeletePB, setConfirmDeletePB] = useState(false);

  const reactions: any[] = pb.reactions ?? [];
  const comments: any[] = pb.comments ?? [];
  const reactionGroups = reactions.reduce(
    (acc: Record<string, number>, r: any) => { acc[r.emoji] = (acc[r.emoji] ?? 0) + 1; return acc; },
    {} as Record<string, number>
  );
  const myReaction = reactions.find((r) => r.reactor_type === "athlete" && r.reactor_id === athleteId);

  const handleReact = async (emoji: string) => {
    if (reacting) return;
    setReacting(true);
    try {
      if (myReaction?.emoji === emoji) {
        // Toggle off — remove my reaction
        await fetch(`/api/athlete-link/pb-reactions?token=${token}&pb_id=${pb.id}`, { method: "DELETE" });
        onPbUpdated({ ...pb, reactions: reactions.filter((r) => r !== myReaction) });
      } else {
        const res = await fetch("/api/athlete-link/pb-reactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, pb_id: pb.id, emoji }),
        });
        const data = await res.json();
        if (data.reaction) {
          const nextReactions = reactions.filter((r) => !(r.reactor_type === "athlete" && r.reactor_id === athleteId));
          nextReactions.push(data.reaction);
          onPbUpdated({ ...pb, reactions: nextReactions });
        }
      }
    } finally {
      setReacting(false);
    }
  };

  const handleComment = async () => {
    if (!commentText.trim() || sending) return;
    setSending(true);
    try {
      const res = await fetch("/api/athlete-link/pb-comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, pb_id: pb.id, body: commentText.trim() }),
      });
      const data = await res.json();
      if (data.comment) {
        onPbUpdated({ ...pb, comments: [...comments, data.comment] });
        setCommentText("");
      }
    } finally {
      setSending(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    setDeletingComment(commentId);
    try {
      await fetch("/api/athlete-link/pb-comments", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, comment_id: commentId }),
      });
      onPbUpdated({ ...pb, comments: comments.filter((c: any) => c.id !== commentId) });
    } finally {
      setDeletingComment(null);
    }
  };

  const handleDeletePB = async () => {
    try {
      await fetch("/api/athlete-link/pbs", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, pb_id: pb.id }),
      });
      onPbDeleted(pb.id);
    } catch { /* silent */ }
  };

  return (
    <div style={s.pbCard}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div style={s.pbAthlete}>{pb.athlete?.name}</div>
        {pb.athlete_id === athleteId && (
          confirmDeletePB ? (
            <div style={{ display: "flex", gap: 6 }}>
              <button
                style={{ background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 6, padding: "3px 8px", fontSize: 11, cursor: "pointer" }}
                onClick={handleDeletePB}
              >Delete</button>
              <button
                style={{ background: "transparent", border: "none", color: "var(--mute)", fontSize: 11, cursor: "pointer" }}
                onClick={() => setConfirmDeletePB(false)}
              >Cancel</button>
            </div>
          ) : (
            <button
              style={{ background: "transparent", border: "none", color: "var(--mute)", fontSize: 14, cursor: "pointer", padding: "0 0 0 8px", opacity: 0.6 }}
              onClick={() => setConfirmDeletePB(true)}
              title="Delete this PB"
            >✕</button>
          )
        )}
      </div>
      <div style={s.pbExercise}>{pb.exercise_name}{pbTypeLabel(pb.pb_type) ? ` · ${pbTypeLabel(pb.pb_type)}` : ""}</div>
      <div style={s.pbWeight}>{formatPBValue(pb)}</div>
      <div style={s.pbDate}>{pb.date} · {timeAgo(pb.created_at)}</div>

      <div style={s.reactionArea}>
        {Object.entries(reactionGroups).map(([emoji, count]) => (
          <span key={emoji} style={s.reactionChip}>{emoji} {count as number}</span>
        ))}
        {REACTION_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            style={{ ...s.reactionBtn, ...(myReaction?.emoji === emoji ? s.reactionBtnActive : {}) }}
            onClick={() => handleReact(emoji)}
            disabled={reacting}
          >
            {emoji}
          </button>
        ))}
        <button
          style={s.commentToggleBtn}
          onClick={() => setShowComments((v) => !v)}
        >
          Comments{comments.length > 0 ? ` (${comments.length})` : ""} {showComments ? "▴" : "▾"}
        </button>
      </div>

      {showComments && (
        <div style={s.commentArea}>
          {comments.map((c: any) => (
            <div key={c.id} style={s.commentRow}>
              <span style={s.commentAuthor}>{c.author_name}</span>
              <span style={{ ...s.commentBody, flex: 1 }}>{c.body}</span>
              {c.author_id === athleteId && c.author_type === "athlete" && (
                <button
                  onClick={() => handleDeleteComment(c.id)}
                  disabled={deletingComment === c.id}
                  style={{ background: "transparent", border: "none", color: "var(--mute)", fontSize: 11, cursor: "pointer", padding: "0 2px", opacity: deletingComment === c.id ? 0.3 : 0.5, flexShrink: 0 }}
                  title="Delete comment"
                >✕</button>
              )}
            </div>
          ))}
          {comments.length === 0 && <div style={s.commentEmpty}>No comments yet</div>}
          <div style={s.commentInputRow}>
            <input
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleComment(); }}
              placeholder="Add a comment..."
              style={s.commentInput}
            />
            <button
              style={{ ...s.commentSendBtn, opacity: sending ? 0.5 : 1 }}
              onClick={handleComment}
              disabled={sending}
            >
              Send
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: { minHeight: "100vh", background: "var(--bg)", display: "flex", flexDirection: "column" },
  header: { height: 56, background: "var(--ink)", borderBottom: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 16px", flexShrink: 0 },
  brand: { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20, letterSpacing: 2, color: "var(--accent)" },
  backBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "6px 12px", fontSize: 13, cursor: "pointer" },
  // One swipeable row on phones: the tabs never wrap or push the page
  // wider - they scroll sideways, and the open one scrolls into view.
  tabs: {
    display: "flex", borderBottom: "1px solid var(--line)", padding: "0 8px",
    overflowX: "auto", overflowY: "hidden", WebkitOverflowScrolling: "touch",
    scrollbarWidth: "none", maxWidth: "100%", flexShrink: 0,
  },
  tab: { background: "transparent", border: "none", borderBottom: "2px solid transparent", color: "var(--mute)", padding: "14px 14px", fontSize: 14, fontWeight: 600, cursor: "pointer", marginBottom: -1, whiteSpace: "nowrap", flexShrink: 0 },
  tabActive: { color: "var(--text)", borderBottomColor: "var(--accent)" },
  loading: { fontSize: 14, color: "var(--mute)", padding: "24px 16px" },
  errorBox: { background: "#2a0c0c", color: "#FF6B6B", borderRadius: 8, padding: "10px 16px", fontSize: 13, margin: "12px 16px" },
  content: { padding: 16, display: "flex", flexDirection: "column", gap: 10 },
  empty: { fontSize: 14, color: "var(--mute)", fontStyle: "italic", padding: "12px 0" },
  annCard: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 14 },
  annPinned: { borderColor: "var(--accent)", background: "var(--accent-dim)" },
  pinnedTag: { fontSize: 11, color: "var(--accent)", fontWeight: 700, marginBottom: 6 },
  annTitle: { fontSize: 16, fontWeight: 700, color: "var(--text)" },
  annMeta: { fontSize: 12, color: "var(--mute)", marginTop: 4 },
  annBody: { fontSize: 14, color: "var(--mute)", marginTop: 8, lineHeight: 1.6 },
  pbCard: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 14 },
  pbAthlete: { fontSize: 12, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const, letterSpacing: "0.05em" },
  pbExercise: { fontSize: 15, fontWeight: 700, color: "var(--accent)", marginTop: 4 },
  pbWeight: { fontSize: 22, fontWeight: 700, color: "var(--text)", marginTop: 4 },
  pbDate: { fontSize: 11, color: "var(--mute)", marginTop: 4 },
  reactions: { display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" as const },
  reactionChip: { background: "var(--ink)", borderRadius: 6, padding: "2px 8px", fontSize: 13 },
  reactionArea: { display: "flex", alignItems: "center", gap: 6, marginTop: 10, flexWrap: "wrap" as const },
  reactionBtn: {
    width: 32, height: 32, borderRadius: 8, border: "1px solid var(--line)",
    background: "var(--ink)", fontSize: 15, cursor: "pointer", display: "flex",
    alignItems: "center", justifyContent: "center", flexShrink: 0,
  },
  reactionBtnActive: { background: "var(--accent-dim)", borderColor: "var(--accent)" },
  commentToggleBtn: {
    background: "transparent", border: "none", color: "var(--mute)", fontSize: 12,
    cursor: "pointer", display: "flex", alignItems: "center", gap: 4, marginLeft: "auto",
  },
  commentArea: {
    borderTop: "1px solid var(--line)", paddingTop: 8, marginTop: 10,
    display: "flex", flexDirection: "column" as const, gap: 6,
  },
  commentRow: { fontSize: 12, display: "flex", gap: 6 },
  commentAuthor: { fontWeight: 700, color: "var(--text)", flexShrink: 0 },
  commentBody: { color: "var(--mute)" },
  commentEmpty: { fontSize: 12, color: "var(--mute)" },
  commentInputRow: { display: "flex", gap: 6, marginTop: 4 },
  commentInput: {
    flex: 1, background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)",
    borderRadius: 8, padding: "6px 10px", fontSize: 16,
  },
  commentSendBtn: {
    background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8,
    padding: "6px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer",
  },
  chatPage: { display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" },
  groupPicker: { display: "flex", gap: 8, padding: "10px 16px", flexWrap: "wrap" as const, borderBottom: "1px solid var(--line)" },
  groupBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "6px 12px", fontSize: 13, cursor: "pointer", display: "flex", alignItems: "center" },
  chatGroupLabel: { fontSize: 12, fontWeight: 700, color: "var(--mute)", padding: "8px 16px 4px", textTransform: "uppercase" as const, letterSpacing: "0.06em" },
  messageList: { flex: 1, overflowY: "auto", padding: "12px 16px", minHeight: 300, maxHeight: "calc(100vh - 280px)" },
  senderName: { fontSize: 11, fontWeight: 700, color: "var(--mute)", marginBottom: 3, textTransform: "uppercase" as const, letterSpacing: "0.04em" },
  bubble: { borderRadius: 12, padding: "9px 12px", fontSize: 14, lineHeight: 1.4, wordBreak: "break-word" as const },
  bubbleMe: { background: "var(--accent)", color: "#0a1420", borderBottomRightRadius: 4 },
  bubbleThem: { background: "var(--panel)", border: "1px solid var(--line)", color: "var(--text)", borderBottomLeftRadius: 4 },
  msgTime: { fontSize: 10, color: "var(--mute)", marginTop: 3, opacity: 0.7 },
  inputRow: { display: "flex", gap: 8, padding: "10px 16px", borderTop: "1px solid var(--line)", background: "var(--ink)" },
  chatInput: { flex: 1, background: "var(--panel)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 10, padding: "10px 12px", fontSize: 16 },
  sendBtn: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 10, padding: "10px 18px", fontSize: 14, fontWeight: 700, cursor: "pointer" },
};
