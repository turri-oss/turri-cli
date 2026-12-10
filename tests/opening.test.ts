import { describe, expect, it } from "vitest";
import { IN_PLACE_ENV, openOptions } from "../src/opening.ts";

describe("how turri opens a codebase's project", () => {
  it("builds into the codebase only under --in-place, and forwards captureConformance and pulseMode", () => {
    expect(openOptions({})).toEqual({});
    expect(openOptions({ [IN_PLACE_ENV]: "1" })).toEqual({ buildInto: true });
    expect(openOptions({ [IN_PLACE_ENV]: "1" }, { captureConformance: false, pulseMode: "module" })).toEqual({
      buildInto: true,
      captureConformance: false,
      pulseMode: "module",
    });
  });
});
