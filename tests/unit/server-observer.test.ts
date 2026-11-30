import { describe, expect, it } from "vitest";
import { observerFromCf } from "../../src/lib/server-observer";

describe("observerFromCf", () => {
  it("extracts coarse location", () => {
    expect(
      observerFromCf({
        latitude: "35.86",
        longitude: "139.65",
        city: "Saitama",
        country: "JP",
        timezone: "Asia/Tokyo",
      }),
    ).toEqual({
      lat: 35.86,
      lon: 139.65,
      city: "Saitama",
      country: "JP",
      timezone: "Asia/Tokyo",
      source: "cf",
    });
  });
  it("returns null when absent or invalid", () => {
    expect(observerFromCf(undefined)).toBeNull();
    expect(observerFromCf({})).toBeNull();
    expect(observerFromCf({ latitude: "abc", longitude: "1" })).toBeNull();
    expect(observerFromCf({ latitude: "95", longitude: "1" })).toBeNull();
  });
  it("nulls empty strings", () => {
    expect(observerFromCf({ latitude: 1, longitude: 2, city: "" })?.city).toBeNull();
  });
});
