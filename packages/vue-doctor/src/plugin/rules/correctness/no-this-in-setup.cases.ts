import type { RuleCases } from "../../rule-cases.js";

const cases: RuleCases = {
  valid: [
    {
      name: "this in Options API methods",
      filename: "src/Comp.vue",
      code: `<script>\nexport default { methods: { go() { this.$router.push("/"); } } };\n</script>\n`,
    },
    {
      name: "this in a computed getter and data()",
      filename: "src/Comp.vue",
      code: `<script>\nexport default { data() { return { a: 1 }; }, computed: { b() { return this.a + 1; } } };\n</script>\n`,
    },
    {
      name: "legacy constructor function inside script setup binds its own this",
      filename: "src/Comp.vue",
      code: `<script setup>\nfunction Point(x) { this.x = x; }\nconst point = new Point(1);\n</script>\n`,
    },
    {
      name: "class component fields in a plain script",
      filename: "src/Comp.vue",
      code: `<script lang="ts">\nexport default class Editor extends Vue {\n  columns = this.$store.state.columns;\n  label = () => this.columns.length;\n}\n</script>\n`,
    },
    {
      name: "class field inside script setup binds the instance",
      filename: "src/Comp.vue",
      code: `<script setup>\nclass Counter { start = 1; count = this.start; static { this.total = 0; } }\nconst counter = new Counter();\n</script>\n`,
    },
    {
      name: "Options API method that happens to be called setup",
      filename: "src/Comp.vue",
      code: `<script>\nexport default { methods: { setup() { this.ens = new ENS(this.network); } } };\n</script>\n`,
    },
    {
      name: "class method called setup",
      code: `export class Clock { setup(settings) { this.settings = settings; } }\n`,
    },
    {
      name: "setup() of an object that is not a component",
      code: `export default { name: "plugin", setup(build) { this.build = build; } };\n`,
    },
    {
      name: "class method in a plain module",
      code: `export class Counter { count = 0; increment() { this.count += 1; } }\n`,
    },
  ],
  invalid: [
    {
      name: "this at the top level of script setup",
      filename: "src/Comp.vue",
      code: `<script setup>\nconst router = this.$router;\n</script>\n`,
    },
    {
      name: "this inside setup()",
      filename: "src/Comp.vue",
      code: `<script>\nexport default { setup() { this.count = 1; } };\n</script>\n`,
    },
    {
      name: "this inside an arrow function nested in setup()",
      code: `export default { props: ["to"], setup() { const go = () => this.router; return { go }; } };\n`,
    },
  ],
};

export default cases;
