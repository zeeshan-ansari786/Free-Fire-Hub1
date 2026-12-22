import { defineConfig } from "orval";
import path from "path";

/**
 * Zod-only codegen: regenerates lib/api-zod from openapi.yaml without
 * touching the React client (lib/api-client-react), which is regenerated
 * separately with the full orval.config.ts.
 * Usage: orval --config ./orval.zod.config.ts
 */
const root = path.resolve(__dirname, "..", "..");
const apiZodSrc = path.resolve(root, "lib", "api-zod", "src");

export default defineConfig({
  zod: {
    input: { target: "./openapi.yaml" },
    output: {
      workspace: apiZodSrc,
      client: "zod",
      target: "generated",
      schemas: { path: "generated/types", type: "typescript" },
      mode: "split",
      clean: true,
      prettier: true,
      override: {
        zod: {
          coerce: {
            query: ["boolean", "number", "string"],
            param: ["boolean", "number", "string"],
            body: ["bigint", "date"],
            response: ["bigint", "date"],
          },
        },
        useDates: true,
        useBigInt: true,
      },
    },
  },
});
