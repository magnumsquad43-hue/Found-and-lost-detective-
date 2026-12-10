"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Eye,
  KeyRound,
  Lock,
  MapPin,
  MessageSquare,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  calculateGeoScore,
  calculateTimeScore,
  CAMPUS_ZONES,
  haversineMeters,
  ITEM_CATEGORIES,
} from "@/lib/scoring";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { ClaimRow, ClaimStatus, ItemRow } from "@/lib/types";

const STATE_MACHINE_STEPS: ClaimStatus[] = [
  "MATCH_PENDING",
  "VERIFYING",
  "VERIFIED",
  "AWAITING_DROPOFF",
  "AT_DESK",
  "RECOVERED",
];

function getStepIndex(status: ClaimStatus | undefined): number {
  if (!status) return -1;
  return STATE_MACHINE_STEPS.indexOf(status);
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    INDEXED: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    SEARCHING: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
    CLAIMED: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    MATCH_PENDING: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    VERIFYING: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    VERIFIED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    AWAITING_DROPOFF: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
    AT_DESK: "bg-blue-500/15 text-blue-300 border-blue-500/30",
    RECOVERED: "bg-green-500/20 text-green-300 border-green-500/40",
    DISPUTED: "bg-orange-500/15 text-orange-300 border-orange-500/30",
    REJECTED: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  };

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${
        styles[status] || "bg-zinc-800 text-zinc-300 border-zinc-700"
      }`}
    >
      {status}
    </span>
  );
}

export default function LostAndFoundDetectivePage() {
  const [activeTab, setActiveTab] = useState<"FOUND" | "LOST">("FOUND");

  // Blackboard state
  const [items, setItems] = useState<ItemRow[]>([]);
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [realtimeConnected, setRealtimeConnected] = useState(false);

  // Found form state
  const [foundCategory, setFoundCategory] = useState<string>(ITEM_CATEGORIES[0]);
  const [foundDescription, setFoundDescription] = useState("");
  const [foundZone, setFoundZone] = useState(CAMPUS_ZONES[0].name);
  const [foundImageBase64, setFoundImageBase64] = useState<string>("");
  const [foundImageMime, setFoundImageMime] = useState<string>("image/jpeg");
  const [foundImageName, setFoundImageName] = useState<string>("");

  // Lost form state
  const [lostCategory, setLostCategory] = useState<string>(ITEM_CATEGORIES[0]);
  const [lostDescription, setLostDescription] = useState("");
  const [lostZone, setLostZone] = useState(CAMPUS_ZONES[1].name);
  const [ambiguousTags, setAmbiguousTags] = useState<string[]>([]);
  const [isAmbiguous, setIsAmbiguous] = useState(false);

  // Detective & Logistics interaction state
  const [chatInput, setChatInput] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);
  const [detectiveLoading, setDetectiveLoading] = useState(false);
  const [logisticsLoading, setLogisticsLoading] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{
    type: "info" | "error" | "success";
    text: string;
  } | null>(null);

  const fetchBlackboard = useCallback(async () => {
    try {
      const res = await fetch("/api/blackboard", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        items?: ItemRow[];
        claims?: ClaimRow[];
      };
      if (data.items) {
        setItems(data.items);
        setSelectedItemId((prev) => prev || data.items?.[0]?.id || null);
      }
      if (data.claims) {
        setClaims(data.claims);
        setSelectedClaimId((prev) => prev || data.claims?.[0]?.id || null);
      }
    } catch {
      // ignore initial network hiccups
    }
  }, []);

  useEffect(() => {
    fetchBlackboard();

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      const interval = setInterval(fetchBlackboard, 4000);
      return () => clearInterval(interval);
    }

    const channel = supabase
      .channel("blackboard-swarm-inspector")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "items" },
        (payload) => {
          const newItem = payload.new as ItemRow;
          if (payload.eventType === "INSERT") {
            setItems((prev) => [
              newItem,
              ...prev.filter((item) => item.id !== newItem.id),
            ]);
            setSelectedItemId(newItem.id);
          } else if (payload.eventType === "UPDATE") {
            setItems((prev) =>
              prev.map((item) => (item.id === newItem.id ? newItem : item))
            );
          } else if (payload.eventType === "DELETE") {
            const oldId = (payload.old as { id?: string })?.id;
            if (oldId) {
              setItems((prev) => prev.filter((item) => item.id !== oldId));
            }
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "claims" },
        (payload) => {
          const newClaim = payload.new as ClaimRow;
          if (payload.eventType === "INSERT") {
            setClaims((prev) => [
              newClaim,
              ...prev.filter((claim) => claim.id !== newClaim.id),
            ]);
            setSelectedClaimId(newClaim.id);
          } else if (payload.eventType === "UPDATE") {
            setClaims((prev) =>
              prev.map((claim) => (claim.id === newClaim.id ? newClaim : claim))
            );
          } else if (payload.eventType === "DELETE") {
            const oldId = (payload.old as { id?: string })?.id;
            if (oldId) {
              setClaims((prev) => prev.filter((claim) => claim.id !== oldId));
            }
          }
        }
      )
      .subscribe((status) => {
        setRealtimeConnected(status === "SUBSCRIBED");
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchBlackboard]);

  const itemsById = useMemo(() => {
    const map = new Map<string, ItemRow>();
    for (const item of items) {
      map.set(item.id, item);
    }
    return map;
  }, [items]);

  const selectedClaim = useMemo(
    () => claims.find((c) => c.id === selectedClaimId) || claims[0] || null,
    [claims, selectedClaimId]
  );

  const selectedFoundItem = useMemo(() => {
    if (selectedClaim) {
      return itemsById.get(selectedClaim.found_item_id) || null;
    }
    if (selectedItemId) {
      const it = itemsById.get(selectedItemId);
      if (it) return it;
    }
    return items.find((i) => i.type === "FOUND") || items[0] || null;
  }, [selectedClaim, selectedItemId, itemsById, items]);

  const selectedLostItem = useMemo(() => {
    if (selectedClaim) {
      return itemsById.get(selectedClaim.lost_item_id) || null;
    }
    return null;
  }, [selectedClaim, itemsById]);

  const scoreBreakdown = useMemo(() => {
    if (!selectedClaim || !selectedLostItem || !selectedFoundItem) {
      return null;
    }
    const dist = haversineMeters(
      selectedLostItem.zone_lat,
      selectedLostItem.zone_lng,
      selectedFoundItem.zone_lat,
      selectedFoundItem.zone_lng
    );
    const hours =
      (new Date(selectedFoundItem.event_timestamp).getTime() -
        new Date(selectedLostItem.event_timestamp).getTime()) /
      (1000 * 60 * 60);
    const geoScore = calculateGeoScore(dist);
    const timeScore = calculateTimeScore(hours);
    const geoContribution = geoScore * 0.3;
    const timeContribution = timeScore * 0.2;
    const total = Number(selectedClaim.match_score) || 0;
    const visualScore = Math.min(
      100,
      Math.max(0, (total - geoContribution - timeContribution) / 0.5)
    );
    const visualContribution = visualScore * 0.5;

    return {
      total: Number(total.toFixed(2)),
      dist: Number(dist.toFixed(1)),
      hours: Number(Math.max(0, hours).toFixed(2)),
      visualScore: Number(visualScore.toFixed(1)),
      visualContribution: Number(visualContribution.toFixed(2)),
      geoScore: Number(geoScore.toFixed(1)),
      geoContribution: Number(geoContribution.toFixed(2)),
      timeScore: Number(timeScore.toFixed(1)),
      timeContribution: Number(timeContribution.toFixed(2)),
    };
  }, [selectedClaim, selectedLostItem, selectedFoundItem]);

  const graderLogs = useMemo(() => {
    if (!selectedClaim || !Array.isArray(selectedClaim.chat_history)) return [];
    return selectedClaim.chat_history
      .filter((t) => t.grader_audit)
      .map((t, index) => ({
        turn: index + 1,
        userMessage: t.content,
        audit: t.grader_audit!,
        timestamp: t.timestamp,
      }));
  }, [selectedClaim]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFoundImageName(file.name);
    setFoundImageMime(file.type || "image/jpeg");

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      setFoundImageBase64(result);
    };
    reader.readAsDataURL(file);
  };

  const handleReportSubmit = async (type: "FOUND" | "LOST") => {
    const isFound = type === "FOUND";
    const category = isFound ? foundCategory : lostCategory;
    const description = isFound ? foundDescription : lostDescription;
    const zoneName = isFound ? foundZone : lostZone;
    const zone =
      CAMPUS_ZONES.find((z) => z.name === zoneName) || CAMPUS_ZONES[0];

    if (!description.trim()) {
      setBannerMessage({
        type: "error",
        text: "Please enter an item description before submitting.",
      });
      return;
    }

    setSubmittingReport(true);
    setBannerMessage(null);

    try {
      const res = await fetch("/api/agents/profiler", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          user_id: isFound ? "finder-alice" : "owner-bob",
          category,
          description: description.trim(),
          imageBase64: isFound && foundImageBase64 ? foundImageBase64 : undefined,
          mimeType: isFound && foundImageBase64 ? foundImageMime : undefined,
          zone_name: zone.name,
          zone_lat: zone.lat,
          zone_lng: zone.lng,
          event_timestamp: new Date().toISOString(),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Profiler submission failed.");
      }

      if (!isFound) {
        const ambiguous = Boolean(data.extraction?.is_ambiguous);
        setIsAmbiguous(ambiguous);
        setAmbiguousTags(
          ambiguous ? data.extraction?.clarifying_tags || [] : []
        );
      } else {
        setFoundDescription("");
        setFoundImageBase64("");
        setFoundImageName("");
      }

      if (data.item?.id) {
        setSelectedItemId(data.item.id);
      }

      const createdClaimsCount = data.matchmaker?.claims_created || 0;
      const firstMatchClaim = data.matchmaker?.results?.find(
        (r: { claim?: ClaimRow }) => r.claim
      )?.claim;

      if (firstMatchClaim?.id) {
        setSelectedClaimId(firstMatchClaim.id);
      }

      setBannerMessage({
        type: "success",
        text: `${type} item indexed by Agent 1. Agent 2 evaluated ${
          data.matchmaker?.candidates_evaluated ?? 0
        } candidates and created ${createdClaimsCount} claim(s).`,
      });

      await fetchBlackboard();
    } catch (err) {
      setBannerMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to submit report.",
      });
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleDetectiveTurn = async (message?: string) => {
    if (!selectedClaim) return;
    setDetectiveLoading(true);
    setBannerMessage(null);

    try {
      const res = await fetch("/api/agents/detective", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          claim_id: selectedClaim.id,
          user_message: message,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Detective verification error.");
      }

      if (message) {
        setChatInput("");
      }

      if (data.conflict_23505) {
        setBannerMessage({
          type: "error",
          text: "DB Guardrail (23505): Another claimant already verified this item. Claim moved to DISPUTED.",
        });
      } else if (data.claim?.status === "AWAITING_DROPOFF") {
        setBannerMessage({
          type: "success",
          text: `Ownership verified! Agent 4 Logistics assigned ${data.claim.safe_zone_name}.`,
        });
      }

      await fetchBlackboard();
    } catch (err) {
      setBannerMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Detective request failed.",
      });
    } finally {
      setDetectiveLoading(false);
    }
  };

  const handleDeskAction = async (
    action: "SCAN_DROPOFF" | "VERIFY_PICKUP",
    code: string | null
  ) => {
    if (!selectedClaim || !code) return;
    setLogisticsLoading(true);
    setBannerMessage(null);

    try {
      const res = await fetch("/api/agents/logistics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          claim_id: selectedClaim.id,
          action,
          code,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Logistics action failed.");
      }

      setBannerMessage({
        type: "success",
        text: data.message || "Desk state updated.",
      });

      await fetchBlackboard();
    } catch (err) {
      setBannerMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Logistics request failed.",
      });
    } finally {
      setLogisticsLoading(false);
    }
  };

  const appendClarifyingChip = (chip: string) => {
    setLostDescription((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return `${chip}: `;
      if (trimmed.toLowerCase().includes(chip.toLowerCase())) return prev;
      return `${trimmed}, ${chip}: `;
    });
  };

  const activeClaimStepIndex = getStepIndex(selectedClaim?.status);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between px-6 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Search className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-zinc-100">
                The Lost &amp; Found Detective
              </h1>
              <p className="text-xs text-zinc-400">
                4-Agent Event-Driven Swarm • Supabase PostgreSQL + pgvector Blackboard
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                realtimeConnected
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-300"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  realtimeConnected
                    ? "animate-pulse bg-emerald-400"
                    : "bg-amber-400"
                }`}
              />
              {realtimeConnected ? "Supabase Realtime Live" : "Blackboard Poll Sync"}
            </span>
            <button
              onClick={fetchBlackboard}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>
      </header>

      {bannerMessage && (
        <div className="mx-auto max-w-[1600px] px-6 pt-4">
          <div
            className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs ${
              bannerMessage.type === "error"
                ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                : bannerMessage.type === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : "border-sky-500/30 bg-sky-500/10 text-sky-200"
            }`}
          >
            <span>{bannerMessage.text}</span>
            <button
              onClick={() => setBannerMessage(null)}
              className="ml-4 text-zinc-400 hover:text-zinc-200"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Split Screen Layout */}
      <main className="mx-auto grid max-w-[1600px] grid-cols-1 gap-6 p-6 lg:grid-cols-12">
        {/* LEFT PANE: User Simulator */}
        <section className="space-y-6 lg:col-span-6">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
                  User Simulator
                </h2>
                <p className="text-xs text-zinc-500">
                  Simulate Finder &amp; Owner flows into Agent 1 Profiler
                </p>
              </div>
              <div className="flex rounded-lg border border-zinc-800 bg-zinc-950 p-1">
                <button
                  onClick={() => setActiveTab("FOUND")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === "FOUND"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Report Found Item
                </button>
                <button
                  onClick={() => setActiveTab("LOST")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === "LOST"
                      ? "bg-indigo-500/20 text-indigo-300"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Report Lost Item
                </button>
              </div>
            </div>

            {activeTab === "FOUND" ? (
              <div className="space-y-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-400">
                      Category
                    </label>
                    <select
                      value={foundCategory}
                      onChange={(e) => setFoundCategory(e.target.value)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
                    >
                      {ITEM_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-400">
                      Campus Zone (Lat / Lng)
                    </label>
                    <select
                      value={foundZone}
                      onChange={(e) => setFoundZone(e.target.value)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
                    >
                      {CAMPUS_ZONES.map((z) => (
                        <option key={z.name} value={z.name}>
                          {z.name} ({z.lat.toFixed(4)}, {z.lng.toFixed(4)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-400">
                    Description (include secret traits like stickers, scratches, or contents)
                  </label>
                  <textarea
                    rows={3}
                    value={foundDescription}
                    onChange={(e) => setFoundDescription(e.target.value)}
                    placeholder="e.g., Navy JanSport backpack found near study carrels. Has a cracked left zipper pull, a NASA sticker inside the front pocket, and a blue TI-84 calculator inside."
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-400">
                    Item Photo (optional, converted to base64 for Gemini Vision)
                  </label>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-zinc-700 bg-zinc-950 px-3.5 py-2 text-xs text-zinc-300 hover:border-emerald-500/60">
                      <Upload className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{foundImageName || "Upload Image"}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleImageUpload}
                        className="hidden"
                      />
                    </label>
                    {foundImageBase64 && (
                      <button
                        type="button"
                        onClick={() => {
                          setFoundImageBase64("");
                          setFoundImageName("");
                        }}
                        className="text-xs text-rose-400 hover:text-rose-300"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                <button
                  disabled={submittingReport}
                  onClick={() => handleReportSubmit("FOUND")}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Sparkles className="h-4 w-4" />
                  {submittingReport
                    ? "Running Agent 1 Profiler + Agent 2 Matchmaker..."
                    : "Submit Found Item"}
                </button>
              </div>
            ) : (
              <div className="space-y-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-400">
                      Category
                    </label>
                    <select
                      value={lostCategory}
                      onChange={(e) => setLostCategory(e.target.value)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none"
                    >
                      {ITEM_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-400">
                      Last Seen Campus Zone
                    </label>
                    <select
                      value={lostZone}
                      onChange={(e) => setLostZone(e.target.value)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none"
                    >
                      {CAMPUS_ZONES.map((z) => (
                        <option key={z.name} value={z.name}>
                          {z.name} ({z.lat.toFixed(4)}, {z.lng.toFixed(4)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-400">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    value={lostDescription}
                    onChange={(e) => setLostDescription(e.target.value)}
                    placeholder="e.g., Lost my navy JanSport backpack near the Student Union."
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                {isAmbiguous && ambiguousTags.length > 0 && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Agent 1 flagged description as ambiguous — tap to refine:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {ambiguousTags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => appendClarifyingChip(tag)}
                          className="rounded-full border border-amber-400/40 bg-zinc-950 px-3 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
                        >
                          + {tag}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  disabled={submittingReport}
                  onClick={() => handleReportSubmit("LOST")}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
                >
                  <Search className="h-4 w-4" />
                  {submittingReport
                    ? "Running Agent 1 Profiler + Agent 2 Matchmaker..."
                    : "Submit Lost Item"}
                </button>
              </div>
            )}
          </div>

          {/* Active Claims & Detective Chat */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
                  Active Claims &amp; Detective Chat
                </h2>
                <p className="text-xs text-zinc-500">
                  Agent 3 Adversarial 3-Turn Verification &amp; Agent 4 Desk Recovery
                </p>
              </div>
              <span className="rounded-md bg-zinc-800 px-2 py-1 text-xs text-zinc-300">
                {claims.length} Claim(s)
              </span>
            </div>

            {claims.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-950/60 p-6 text-center text-xs text-zinc-500">
                No matched claims yet. Submit a matching Found and Lost item in the same category to trigger Agent 2.
              </div>
            ) : (
              <>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {claims.map((claim) => {
                    const fItem = itemsById.get(claim.found_item_id);
                    const isSelected = selectedClaim?.id === claim.id;
                    return (
                      <button
                        key={claim.id}
                        onClick={() => setSelectedClaimId(claim.id)}
                        className={`flex min-w-[200px] flex-col gap-1 rounded-lg border p-2.5 text-left transition ${
                          isSelected
                            ? "border-violet-500/60 bg-violet-500/10"
                            : "border-zinc-800 bg-zinc-950 hover:border-zinc-700"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-zinc-200">
                            {fItem?.category || "Matched Claim"}
                          </span>
                          <StatusBadge status={claim.status} />
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          Score: {Number(claim.match_score).toFixed(1)} • Conf:{" "}
                          {Number(claim.verification_confidence).toFixed(0)}%
                        </div>
                      </button>
                    );
                  })}
                </div>

                {selectedClaim && (
                  <div className="space-y-4">
                    {/* Detective 3-Turn Chat */}
                    <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3.5">
                      <div className="mb-3 flex items-center justify-between border-b border-zinc-800/80 pb-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-violet-300">
                          <MessageSquare className="h-3.5 w-3.5" />
                          Agent 3 Detective Interrogation (Turn {selectedClaim.turn_count}/3)
                        </div>
                        <StatusBadge status={selectedClaim.status} />
                      </div>

                      <div className="mb-3 max-h-60 space-y-2.5 overflow-y-auto pr-1">
                        {(selectedClaim.chat_history || []).map((turn, idx) => (
                          <div
                            key={idx}
                            className={`rounded-lg px-3 py-2 text-xs ${
                              turn.role === "user"
                                ? "ml-8 border border-indigo-500/30 bg-indigo-500/10 text-indigo-100"
                                : turn.role === "agent"
                                ? "mr-8 border border-violet-500/30 bg-violet-500/10 text-violet-100"
                                : "border border-zinc-800 bg-zinc-900 text-zinc-400"
                            }`}
                          >
                            <div className="mb-0.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider opacity-75">
                              <span>
                                {turn.role === "agent"
                                  ? "Agent 3 (Blind Questioner)"
                                  : turn.role === "user"
                                  ? "Claimant"
                                  : "Swarm Event"}
                              </span>
                            </div>
                            <p className="leading-relaxed">{turn.content}</p>
                          </div>
                        ))}
                      </div>

                      {selectedClaim.status === "MATCH_PENDING" ? (
                        <button
                          disabled={detectiveLoading}
                          onClick={() => handleDetectiveTurn()}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
                        >
                          <Bot className="h-3.5 w-3.5" />
                          {detectiveLoading
                            ? "Starting Verification..."
                            : "Start 3-Turn Verification"}
                        </button>
                      ) : selectedClaim.status === "VERIFYING" ? (
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={chatInput}
                            onChange={(e) => setChatInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && chatInput.trim()) {
                                handleDetectiveTurn(chatInput);
                              }
                            }}
                            placeholder="Answer Agent 3's verification question..."
                            className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-violet-500 focus:outline-none"
                          />
                          <button
                            disabled={detectiveLoading || !chatInput.trim()}
                            onClick={() => handleDetectiveTurn(chatInput)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
                          >
                            <Send className="h-3.5 w-3.5" />
                            {detectiveLoading ? "Grading..." : "Send"}
                          </button>
                        </div>
                      ) : (
                        <div className="text-center text-[11px] text-zinc-500">
                          Verification closed in state{" "}
                          <span className="font-semibold text-zinc-300">
                            {selectedClaim.status}
                          </span>
                          .
                        </div>
                      )}
                    </div>

                    {/* Campus Security Desk Simulator Card */}
                    <div className="rounded-lg border border-cyan-500/25 bg-zinc-950 p-4">
                      <div className="mb-3 flex items-center justify-between">
                        <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
                          <ShieldCheck className="h-4 w-4" />
                          Campus Security Desk Simulator (Agent 4)
                        </div>
                        <span className="text-[11px] text-zinc-400">
                          {selectedClaim.safe_zone_name || "Awaiting Verification"}
                        </span>
                      </div>

                      <div className="mb-3 grid grid-cols-2 gap-2.5 text-xs">
                        <div className="rounded-md border border-zinc-800 bg-zinc-900/70 p-2.5">
                          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                            <QrCode className="h-3.5 w-3.5 text-cyan-400" />
                            Drop-Off QR
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-zinc-100">
                            {selectedClaim.dropoff_qr || "—"}
                          </div>
                        </div>
                        <div className="rounded-md border border-zinc-800 bg-zinc-900/70 p-2.5">
                          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                            <KeyRound className="h-3.5 w-3.5 text-emerald-400" />
                            Owner Pickup OTP
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-zinc-100">
                            {selectedClaim.pickup_otp || "—"}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <button
                          disabled={
                            logisticsLoading ||
                            selectedClaim.status !== "AWAITING_DROPOFF"
                          }
                          onClick={() =>
                            handleDeskAction(
                              "SCAN_DROPOFF",
                              selectedClaim.dropoff_qr
                            )
                          }
                          className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Simulate Finder Drop-Off QR Scan
                        </button>
                        <button
                          disabled={
                            logisticsLoading || selectedClaim.status !== "AT_DESK"
                          }
                          onClick={() =>
                            handleDeskAction(
                              "VERIFY_PICKUP",
                              selectedClaim.pickup_otp
                            )
                          }
                          className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Simulate Owner Pickup OTP Scan
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* RIGHT PANE: Live Swarm Blackboard Inspector */}
        <section className="space-y-5 lg:col-span-6">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
                  Live Swarm Blackboard Inspector
                </h2>
                <p className="text-xs text-zinc-500">
                  Real-time PostgreSQL + pgvector state transitions &amp; agent telemetry
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-400">
                <Activity className="h-3.5 w-3.5 text-emerald-400" />
                {items.length} Items • {claims.length} Claims
              </span>
            </div>

            {/* 1. Live State Machine Badge Tracker */}
            <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">
                  1. Live State Machine Badge Tracker
                </span>
                {selectedClaim && <StatusBadge status={selectedClaim.status} />}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {/* Item indexed state */}
                <span
                  className={`rounded-md border px-2 py-1 text-[11px] font-semibold ${
                    selectedFoundItem
                      ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                      : "border-zinc-800 bg-zinc-900 text-zinc-500"
                  }`}
                >
                  INDEXED
                </span>

                {STATE_MACHINE_STEPS.map((step, index) => {
                  const isCurrent = selectedClaim?.status === step;
                  const isDone =
                    activeClaimStepIndex > index ||
                    selectedClaim?.status === "RECOVERED";

                  return (
                    <React.Fragment key={step}>
                      <span className="text-zinc-600">→</span>
                      <span
                        className={`rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                          isCurrent
                            ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40"
                            : isDone
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                            : "border-zinc-800 bg-zinc-900 text-zinc-500"
                        }`}
                      >
                        {step}
                      </span>
                    </React.Fragment>
                  );
                })}
              </div>

              {(selectedClaim?.status === "DISPUTED" ||
                selectedClaim?.status === "REJECTED") && (
                <div className="mt-2.5 flex items-center gap-2 rounded-md border border-orange-500/30 bg-orange-500/10 px-3 py-1.5 text-xs text-orange-200">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Terminal Branch Active: <strong>{selectedClaim.status}</strong>
                </div>
              )}
            </div>

            {/* 2. Agent 1 Public Features vs Sealed Hidden Traits */}
            <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">
                  2. Agent 1 Profiler: Public vs. Sealed Ground Truth
                </span>
                {selectedFoundItem && (
                  <StatusBadge status={selectedFoundItem.status} />
                )}
              </div>

              {selectedFoundItem ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                      <Eye className="h-3.5 w-3.5" />
                      public_features
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-200">
                      {selectedFoundItem.public_features}
                    </p>
                    <div className="mt-2 flex items-center gap-1 text-[11px] text-zinc-500">
                      <MapPin className="h-3 w-3" />
                      {selectedFoundItem.zone_name} • {selectedFoundItem.type}
                    </div>
                  </div>

                  <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                      <span className="flex items-center gap-1.5">
                        <Lock className="h-3.5 w-3.5" />
                        hidden_traits (Sealed)
                      </span>
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px]">
                        No Claimant Access
                      </span>
                    </div>
                    {Array.isArray(selectedFoundItem.hidden_traits) &&
                    selectedFoundItem.hidden_traits.length > 0 ? (
                      <ul className="space-y-1.5">
                        {selectedFoundItem.hidden_traits.map((trait, idx) => (
                          <li
                            key={idx}
                            className="rounded border border-amber-500/20 bg-zinc-950/80 px-2.5 py-1.5 text-xs"
                          >
                            <span className="font-mono text-[11px] text-amber-300">
                              {trait.category}:
                            </span>{" "}
                            <span className="text-zinc-200">
                              {trait.secret_value}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-zinc-500">
                        [] (No sealed traits extracted)
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-zinc-500">
                  Submit a Found or Lost item to inspect Agent 1 extraction.
                </p>
              )}
            </div>

            {/* 3. Agent 2 Deterministic Score Breakdown */}
            <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">
                  3. Agent 2 Deterministic Match Score (50% / 30% / 20%)
                </span>
                {scoreBreakdown && (
                  <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-bold text-emerald-300">
                    {scoreBreakdown.total} / 100
                  </span>
                )}
              </div>

              {scoreBreakdown ? (
                <div className="grid grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5">
                    <div className="text-[11px] text-zinc-400">
                      Visual (50%)
                    </div>
                    <div className="mt-1 font-mono text-sm font-semibold text-sky-300">
                      {scoreBreakdown.visualScore} × 0.50
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      +{scoreBreakdown.visualContribution} pts
                    </div>
                  </div>

                  <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5">
                    <div className="text-[11px] text-zinc-400">
                      Geo Proximity (30%)
                    </div>
                    <div className="mt-1 font-mono text-sm font-semibold text-emerald-300">
                      {scoreBreakdown.geoScore} × 0.30
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      +{scoreBreakdown.geoContribution} pts ({scoreBreakdown.dist}m)
                    </div>
                  </div>

                  <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5">
                    <div className="text-[11px] text-zinc-400">
                      Causal Time (20%)
                    </div>
                    <div className="mt-1 font-mono text-sm font-semibold text-violet-300">
                      {scoreBreakdown.timeScore} × 0.20
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      +{scoreBreakdown.timeContribution} pts ({scoreBreakdown.hours}h)
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-zinc-500">
                  Awaiting matched claim to display 50% Visual / 30% Geo / 20% Time breakdown.
                </p>
              )}
            </div>

            {/* 4. Agent 3 Split Grader / Questioner & Anti-Injection Log */}
            <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">
                  4. Agent 3 Split Grader / Questioner &amp; Anti-Injection Log
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  &lt;untrusted_user_input&gt; Guard Active
                </span>
              </div>

              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-zinc-400">Verification Confidence</span>
                  <span className="font-mono font-semibold text-zinc-200">
                    {Number(selectedClaim?.verification_confidence || 0).toFixed(0)}%
                    {" "}(Verify ≥ 80%)
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className={`h-full transition-all duration-300 ${
                      (selectedClaim?.verification_confidence || 0) >= 80
                        ? "bg-emerald-500"
                        : (selectedClaim?.verification_confidence || 0) >= 40
                        ? "bg-amber-500"
                        : "bg-rose-500"
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(
                          0,
                          Number(selectedClaim?.verification_confidence || 0)
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>

              {graderLogs.length > 0 ? (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {graderLogs.map((log) => (
                    <div
                      key={log.turn}
                      className="rounded-md border border-zinc-800 bg-zinc-900/70 p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-violet-300">
                          Call 3A Grader • Turn {log.turn}
                        </span>
                        <span className="font-mono text-[11px] text-zinc-300">
                          Confidence: {log.audit.confidence}%
                        </span>
                      </div>
                      <p className="mt-1 text-zinc-400">{log.audit.reasoning}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">
                          Isolated: {String(log.audit.untrusted_input_isolated)}
                        </span>
                        {log.audit.matched_categories.map((cat) => (
                          <span
                            key={cat}
                            className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300"
                          >
                            ✓ {cat}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-zinc-500">
                  No Grader audit entries yet. Start Agent 3 verification on a claim to inspect Call 3A vs. blind Call 3B logs.
                </p>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
