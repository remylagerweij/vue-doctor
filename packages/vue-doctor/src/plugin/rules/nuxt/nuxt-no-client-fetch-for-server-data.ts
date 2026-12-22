import { defineRule } from "../../define-rule.js";
import { WALK_SKIP, WALK_STOP, getStaticKeyName, isFunctionNode, walkAst } from "../../helpers.js";
import { isClientRenderedPage } from "../../nuxt-files.js";
import type { EsTreeNode, RuleContext, RuleVisitors } from "../../types.js";

const MOUNT_HOOKS = new Set(["onMounted", "onBeforeMount"]);

/** `fetch(url, { method: "POST" })`: a write, which does not belong in `useFetch()` during SSR. */
const isWriteRequest = (call: EsTreeNode): boolean => {
  const options = call.arguments?.[1];
  if (options?.type !== "ObjectExpression") return false;
  const method = options.properties.find((property: EsTreeNode) => property.type === "Property" && getStaticKeyName(property) === "method");
  return method !== undefined && !(method.value?.type === "Literal" && /^get$/i.test(String(method.value.value)));
};

/** Whether the hook itself awaits a read with `fetch`/`$fetch`; requests in nested functions run later. */
const loadsData = (body: EsTreeNode): boolean => {
  let found = false;
  walkAst(body, (node) => {
    if (isFunctionNode(node)) return WALK_SKIP;
    if (node.type !== "AwaitExpression") return undefined;
    // `await (await fetch(url)).json()` and `await fetch(url).then(...)` both start with the request.
    let call = node.argument;
    while (call?.type === "CallExpression" && call.callee?.type === "MemberExpression") call = call.callee.object;
    if (call?.type !== "CallExpression" || call.callee?.type !== "Identifier") return undefined;
    if ((call.callee.name !== "fetch" && call.callee.name !== "$fetch") || isWriteRequest(call)) return undefined;
    found = true;
    return WALK_STOP;
  });
  return found;
};

export default defineRule({
  meta: {
    id: "nuxt-no-client-fetch-for-server-data",
    category: "Nuxt",
    defaultSeverity: "warning",
    confidence: "medium",
    frameworks: ["nuxt"],
    fixable: false,
    skipTestFiles: true,
    since: "1.0.0",
    help: "Use `useFetch()` or `useAsyncData()` in Nuxt — data is fetched on the server and avoids client round-trip",
    agentGuidance: "Fetch page data with `useFetch()` or `useAsyncData()` so it is loaded during SSR and not duplicated on the client; do not call `fetch`/`axios` in `onMounted` for initial data.",
  },
  create: (context: RuleContext): RuleVisitors => {
    if (isClientRenderedPage(context)) return {};

    return {
      CallExpression(node: EsTreeNode) {
        if (node.callee?.type !== "Identifier" || !MOUNT_HOOKS.has(node.callee.name)) return;
        const callback = node.arguments?.[0];
        if (callback?.type !== "ArrowFunctionExpression" && callback?.type !== "FunctionExpression") return;
        if (!callback.body || !loadsData(callback.body)) return;
        context.report({
          node,
          message: `fetch() in ${node.callee.name} — use useFetch() or useAsyncData() to fetch data on the server instead`,
        });
      },
    };
  },
});
