import { z } from "zod";

const DAY_MS = 86_400_000;
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;
/** Today plus one day, so clients ahead of the server's timezone are not rejected. */
const notInFuture = (iso: string) => !(dayNumber(iso) > Math.floor(Date.now() / DAY_MS) + 1);

const isoDate = z.iso.date({ error: "Enter a valid date" });
const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const atMost = (max: number) => `Use at most ${max} characters`;
const optionalText = (max: number) =>
  z.preprocess(emptyToNull, z.string().trim().max(max, atMost(max)).nullable().default(null));
const measurement = (min: number, max: number, unit: string) =>
  z.preprocess(
    emptyToNull,
    z
      .number({ error: `Enter a number in ${unit}` })
      .min(min, `Must be at least ${min} ${unit}`)
      .max(max, `Must be at most ${max} ${unit}`)
      .nullable()
      .default(null),
  );

export const kidSchema = z
  .object({
    name: z.string({ error: "Enter a name" }).trim().min(1, "Enter a name").max(60, atMost(60)),
    sex: z.enum(["male", "female"], { error: "Choose boy or girl; the growth curves differ" }),
    birthDate: isoDate.refine(notInFuture, "Birth date is in the future"),
    dueDate: z.preprocess(emptyToNull, isoDate.nullable().default(null)),
    color: z.number().int().min(0).max(7).optional(),
  })
  .refine(
    (k) => {
      if (!k.dueDate) return true;
      const gestationDays = 280 - (dayNumber(k.dueDate) - dayNumber(k.birthDate));
      // Not a number while the birth date is missing, which already has its own message.
      return !(gestationDays < 22 * 7 || gestationDays > 44 * 7);
    },
    { path: ["dueDate"], message: "Due date must put birth between 22 and 44 weeks of gestation" },
  );

export const kidUpdateSchema = kidSchema.safeExtend({
  ownerIds: z.array(z.number().int().positive()).min(1, "Choose at least one owner").optional(),
});

export const entrySchema = z
  .object({
    kidId: z.number({ error: "Choose a kid" }).int().positive(),
    date: isoDate.refine(notInFuture, "Date is in the future"),
    event: optionalText(40),
    weightKg: measurement(0.2, 150, "kg"),
    lengthCm: measurement(20, 220, "cm"),
    headCm: measurement(15, 70, "cm"),
    note: optionalText(500),
  })
  .refine((e) => e.weightKg !== null || e.lengthCm !== null || e.headCm !== null, {
    path: ["weightKg"],
    message: "Enter at least one measurement",
  });

const kidRef = z.union([
  z.object({ babyBuddyId: z.number().int(), kidId: z.number().int().positive() }),
  z.object({ babyBuddyId: z.number().int(), create: kidSchema }),
]);

const babyBuddyUrl = z
  .url({ protocol: /^https?$/, error: "Enter the Baby Buddy address, e.g. https://babybuddy.example.com" })
  .trim();

const ENTER_TOKEN = "Enter the API key from your Baby Buddy user settings";

export const babyBuddyConnectSchema = z.object({
  url: babyBuddyUrl,
  token: z.string({ error: ENTER_TOKEN }).trim().min(1, ENTER_TOKEN),
});

export const babyBuddyImportSchema = babyBuddyConnectSchema.extend({
  weightUnit: z.enum(["kg", "g"]),
  children: z.array(kidRef).min(1, "Choose at least one child"),
});

const NOT_A_BACKUP = "This is not a Baby Plotter backup";

export const backupSchema = z
  .object(
    {
      version: z.literal(1, {
        error: (issue) =>
          typeof issue.input === "number" ? "This backup comes from a different version of Baby Plotter" : NOT_A_BACKUP,
      }),
      exportedAt: z.iso.datetime(),
      kids: z.array(kidSchema.safeExtend({ id: z.number().int().positive(), color: z.number().int().min(0).max(7) })),
      entries: z.array(entrySchema),
    },
    { error: NOT_A_BACKUP },
  )
  .superRefine(({ kids, entries }, ctx) => {
    const birthDates = new Map(kids.map((k) => [k.id, k.birthDate]));
    if (birthDates.size < kids.length) {
      ctx.addIssue({ code: "custom", path: ["kids"], message: "Two kids have the same id" });
    }
    entries.forEach((e, i) => {
      const birthDate = birthDates.get(e.kidId);
      if (birthDate === undefined) {
        ctx.addIssue({ code: "custom", path: ["entries", i, "kidId"], message: "This kid is not in the backup" });
      } else if (e.date < birthDate) {
        ctx.addIssue({ code: "custom", path: ["entries", i, "date"], message: "Date is before the kid's birth date" });
      }
    });
  });

export const restoreSchema = backupSchema.safeExtend({ kidIds: z.array(z.number().int().positive()).optional() });

/** One message per field: the first problem found is the one to fix first. */
export function formatIssues(error: z.ZodError) {
  const seen = new Set<string>();
  return error.issues
    .map((i) => ({ path: i.path.join("."), message: i.message }))
    .filter((i) => !seen.has(i.path) && seen.add(i.path));
}
