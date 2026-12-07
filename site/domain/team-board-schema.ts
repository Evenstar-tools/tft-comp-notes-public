import { z } from "zod";

const boardPosition = z.number().int().min(0).max(27);
const pieceLoadout = z.object({
  instanceId: z.string().uuid(),
  unitId: z.string(),
  stars: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  items: z.array(z.string()).max(3),
});

export const teamBoardSchema = z.object({
  instrumentPositions: z.object({
    maracas: boardPosition.optional(), rainstick: boardPosition.optional(), infernalIdol: boardPosition.optional(),
  }).strict().optional(),
  pieces: z.array(pieceLoadout.extend({ position: boardPosition, alternate: pieceLoadout.optional() })).max(28),
}).strict();
