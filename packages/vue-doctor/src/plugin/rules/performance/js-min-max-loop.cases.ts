import type { RuleCases } from "../../rule-cases.js";

const cases: RuleCases = {
  valid: [
    {
      name: "sort without a comparator orders as text",
      code: `export const first = [10, 9].sort()[0];\n`,
    },
    {
      name: "text comparator",
      code: `export const first = names.sort((a, b) => a.localeCompare(b))[0];\n`,
    },
    {
      name: "comparator on a property selects an object",
      code: `export const cheapest = offers.sort((a, b) => a.price - b.price)[0];\n`,
    },
    {
      name: "k-th smallest value",
      code: `export const kth = values.sort((a, b) => a - b)[k - 1];\n`,
    },
    {
      name: "Math.min and Math.max",
      code: `export const lowest = Math.min(...values);\nexport const highest = Math.max(...values);\n`,
    },
    {
      name: "sorted result stored and used for ranking",
      code: `const ranked = [...scores].sort((a, b) => b - a);\nexport const podium = ranked.slice(0, 3);\n`,
    },
    {
      name: "plain first element without sorting",
      code: `export const first = items[0];\nexport const last = items[items.length - 1];\n`,
    },
    {
      name: "third smallest value needs a sort",
      code: `export const third = values.sort((a, b) => a - b)[2];\n`,
    },
  ],
  invalid: [
    {
      name: "copy, sort descending and take the last for the minimum",
      code: `const sorted = values;\nexport const lowest = [...sorted].sort((a, b) => b - a)[sorted.length - 1];\n`,
    },
    {
      name: "comparator with a block body",
      code: `export const lowest = values.sort(function (x, y) { return x - y; })[0];\n`,
    },
    {
      name: "sort()[0] for the minimum",
      code: `export const lowest = values.sort((a, b) => a - b)[0];\n`,
    },
    {
      name: "sort()[length - 1] for the maximum",
      code: `export const highest = values.sort((a, b) => a - b)[values.length - 1];\n`,
    },
  ],
};

export default cases;
