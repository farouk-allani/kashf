import { describe, expect, it } from "vitest";
import { bookDays } from "../src/days.ts";

const DEC3 = 1796256000; // 2026-12-03T00:00:00Z
const DEC4 = DEC3 + 86_400;

describe("bookDays", () => {
  it("lists each UTC day from creation to the covered end; only past days are closed", () => {
    const days = bookDays({
      createdAt: `${DEC3 + 3600}.123456789`,
      coveredEnd: `${DEC4 + 7200}.000000000`,
    });
    expect(days).toEqual([
      {
        day: "2026-12-03",
        from: `${DEC3}.000000000`,
        to: `${DEC4 - 1}.999999999`,
        closed: true,
      },
      {
        day: "2026-12-04",
        from: `${DEC4}.000000000`,
        to: `${DEC4 + 7200}.000000000`,
        closed: false,
      },
    ]);
  });

  it("closes a day exactly when its last nanosecond is covered", () => {
    const days = bookDays({ createdAt: `${DEC3}.000000000`, coveredEnd: `${DEC4 - 1}.999999999` });
    expect(days).toEqual([
      { day: "2026-12-03", from: `${DEC3}.000000000`, to: `${DEC4 - 1}.999999999`, closed: true },
    ]);
  });

  it("is empty before the account exists", () => {
    expect(bookDays({ createdAt: `${DEC4}.000000000`, coveredEnd: `${DEC3}.000000000` })).toEqual(
      [],
    );
  });
});
