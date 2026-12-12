import { z } from "zod";

const conditionKind = z.enum(["required", "option", "upgrade"]);
const conditionId = z.string().min(1).max(180);
const condition = z.union([
  z.object({ kind: conditionKind, augmentId: conditionId }).strict(),
  z.object({ kind: conditionKind, itemId: conditionId, recipientId: conditionId.optional(), replaces: conditionId.optional() }).strict(),
]);
export const teamConditionsSchema = z.array(condition).optional();
