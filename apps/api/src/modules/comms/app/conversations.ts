import type { Conversation, ConversationList } from "@amar-poribar/shared";
import type { Db } from "../../../platform/db.js";
import { HttpError } from "../../../platform/errors.js";
import type { FamiliesFacade } from "../../families/index.js";
import { conversationsRepo } from "../infra/conversations.repo.js";
import { GROUP_TITLE, membershipRepo } from "../infra/membership.repo.js";
import type { AssertFamilyWritable } from "./guards.js";

export interface ConversationDeps {
  db: Db;
  families: Pick<FamiliesFacade, "listMemberDisplayNames">;
  clock: () => Date;
  assertFamilyWritable: AssertFamilyWritable;
}

type SummaryRow = Awaited<ReturnType<typeof conversationsRepo.listSummaries>>[number];

function preview(message: NonNullable<SummaryRow["last"]>, names: ReadonlyMap<string, string>): string {
  if (message.deleted) return "মুছে ফেলা হয়েছে";
  switch (message.kind) {
    case "voice":
      return "ভয়েস মেসেজ";
    case "video":
      return "ভিডিও মেসেজ";
    case "text":
      return message.body ?? "";
    case "system":
      if (typeof message.meta.text === "string") return message.meta.text;
      if (message.meta.card === "member_joined" && typeof message.meta.userId === "string") {
        const name = names.get(message.meta.userId);
        return name ? `${name} পরিবারে যোগ দিয়েছেন` : "পরিবারে নতুন সদস্য যোগ দিয়েছেন";
      }
      return message.body ?? "";
  }
}

function summarize(
  row: SummaryRow,
  familyId: string,
  userId: string,
  names: ReadonlyMap<string, string>,
): Conversation {
  const members = row.memberIds
    .filter((id) => names.has(id))
    .map((id) => ({ userId: id, displayName: names.get(id) ?? "" }));
  const title =
    row.kind === "group"
      ? (row.title ?? GROUP_TITLE)
      : (members.find((member) => member.userId !== userId)?.displayName ?? row.title);
  const last = row.last;
  return {
    id: row.id,
    familyId,
    kind: row.kind,
    title,
    unread: row.unread,
    members,
    last: last && {
      id: last.id,
      kind: last.kind,
      senderId: last.senderId,
      createdAt: new Date(last.createdAt).toISOString(),
      preview: preview(last, names),
    },
  };
}

export async function listConversations(
  deps: ConversationDeps,
  familyId: string,
  userId: string,
): Promise<ConversationList> {
  const names = await deps.families.listMemberDisplayNames(familyId, userId);
  const rows = await conversationsRepo.listSummaries(deps.db, { familyId, userId });
  const items = rows.map((row) => summarize(row, familyId, userId, names));
  return { totalUnread: items.reduce((sum, item) => sum + item.unread, 0), items };
}

export async function openDirectConversation(
  deps: ConversationDeps,
  familyId: string,
  userId: string,
  withUserId: string,
): Promise<Conversation> {
  const names = await deps.families.listMemberDisplayNames(familyId, userId);
  await deps.assertFamilyWritable(familyId);
  const otherId = withUserId.toLowerCase();
  if (otherId === userId) throw new HttpError(400, "invalid_request", "Choose another family member");
  if (!names.has(otherId)) throw new HttpError(404, "invalid_request", "Family member not found");
  const pair = [userId, otherId].sort();
  return deps.db.transaction(async (tx) => {
    const conversationId = await conversationsRepo.upsertDirect(tx, familyId, pair.join(":"));
    const now = deps.clock();
    for (const id of pair) await membershipRepo.join(tx, conversationId, id, now);
    const [row] = await conversationsRepo.listSummaries(tx, { familyId, userId, conversationId });
    if (!row) throw new Error("comms: direct conversation missing after joining");
    return summarize(row, familyId, userId, names);
  });
}
