import { describe, expect, it, vi } from "vitest";
import { randomIdFactory } from "@/lib/id-factory";

describe("randomIdFactory", () => {
  it("每次创建标识都调用 crypto.randomUUID 并返回本次结果", () => {
    const uuid = vi.spyOn(crypto, "randomUUID").mockReturnValueOnce("test-1").mockReturnValueOnce("test-2");
    expect(randomIdFactory.createId()).toBe("test-1");
    expect(randomIdFactory.createId()).toBe("test-2");
    expect(uuid).toHaveBeenCalledTimes(2);
  });
});
