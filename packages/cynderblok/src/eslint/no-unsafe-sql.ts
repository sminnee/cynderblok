import { AST_NODE_TYPES, ESLintUtils, type TSESTree } from '@typescript-eslint/utils';

const createRule = ESLintUtils.RuleCreator(
  (name) =>
    `https://github.com/sminnee/cynderblok/blob/main/packages/cynderblok/src/eslint/${name}.ts`,
);

/** A pattern for static text that reads as a SQL statement, with keywords in one case. */
const sqlPattern = (k: (word: string) => string) =>
  new RegExp(
    `\\b(${k('select')}\\s[\\s\\S]*\\s${k('from')}|${k('insert')}\\s+${k('into')}` +
      `|${k('update')}\\s+\\S+\\s+${k('set')}|${k('delete')}\\s+${k('from')}` +
      `|(${['create', 'alter', 'drop', 'truncate'].map(k).join('|')})\\s+` +
      `(${['table', 'index', 'view', 'schema', 'function', 'role', 'policy', 'database', 'trigger'].map(k).join('|')})` +
      `|${k('grant')}\\s[\\s\\S]*\\s${k('on')})\\b`,
  );

/** SQL keywords are all lower or all upper case, so a sentence such as
 * `Select a company from ${list}` does not read as SQL. */
const SQL_STATEMENT = [sqlPattern((w) => w), sqlPattern((w) => w.toUpperCase())];
const isSqlStatement = (text: string) => SQL_STATEMENT.some((pattern) => pattern.test(text));

/** The tenant settings. App code that names one could leave its organization. */
const TENANT_SETTING = /\bset_config\b|\bapp\.org_id\b|\bapp\.reach\b/;

type MessageIds = 'dynamicRaw' | 'sqlAsFunction' | 'builtSql' | 'tenantSetting';

/**
 * Reports SQL that is not built with Drizzle's `sql` tag or query builder: dynamic text passed to
 * `sql.raw`, `sql(...)` called as a function, SQL built by a template literal or `+` and passed
 * to a call, and any string that names a tenant setting.
 */
export const noUnsafeSql = createRule<[], MessageIds>({
  name: 'no-unsafe-sql',
  meta: {
    type: 'problem',
    docs: { description: "Require SQL to be built with Drizzle's sql tag or query builder" },
    schema: [],
    messages: {
      dynamicRaw:
        '{{callee}} with text that is not a string literal can inject SQL. Use the sql tag or sql.identifier.',
      sqlAsFunction: 'sql is a template tag. Write sql`...`, not sql(...).',
      builtSql:
        'SQL built by {{how}} can inject SQL. Use the sql tag, whose ${} values are bound as parameters.',
      tenantSetting:
        'Only the kernel sets {{setting}}. App code that sets it could reach another organization.',
    },
  },
  defaultOptions: [],
  create(context) {
    return {
      CallExpression(node) {
        const callee = calleeName(node.callee);
        if (callee === 'sql') {
          context.report({ node, messageId: 'sqlAsFunction' });
        } else if (callee === 'sql.raw') {
          const [first] = node.arguments;
          if (first && !isStaticString(first)) {
            context.report({ node, messageId: 'dynamicRaw', data: { callee } });
          }
        }
        for (const argument of node.arguments) checkBuiltSql(argument);
      },
      NewExpression(node) {
        for (const argument of node.arguments) checkBuiltSql(argument);
      },
      Literal(node) {
        if (typeof node.value === 'string') checkSetting(node, node.value);
      },
      TemplateElement(node) {
        checkSetting(node, node.value.cooked ?? node.value.raw);
      },
    };

    function checkSetting(node: TSESTree.Node, text: string) {
      const match = TENANT_SETTING.exec(text);
      if (match) context.report({ node, messageId: 'tenantSetting', data: { setting: match[0] } });
    }

    function checkBuiltSql(argument: TSESTree.Node) {
      if (argument.type === AST_NODE_TYPES.TemplateLiteral && argument.expressions.length > 0) {
        const text = argument.quasis.map((q) => q.value.cooked ?? q.value.raw).join(' ? ');
        if (isSqlStatement(text)) {
          context.report({
            node: argument,
            messageId: 'builtSql',
            data: { how: 'a template literal' },
          });
        }
      } else if (argument.type === AST_NODE_TYPES.BinaryExpression && argument.operator === '+') {
        const parts = concatParts(argument);
        const dynamic = parts.some((p) => !isStaticString(p));
        const text = parts.map((p) => staticText(p) ?? ' ? ').join('');
        if (dynamic && isSqlStatement(text)) {
          context.report({ node: argument, messageId: 'builtSql', data: { how: 'concatenation' } });
        }
      }
    }
  },
});

function calleeName(callee: TSESTree.Expression): string | undefined {
  if (callee.type === AST_NODE_TYPES.Identifier) return callee.name;
  if (
    callee.type === AST_NODE_TYPES.MemberExpression &&
    !callee.computed &&
    callee.object.type === AST_NODE_TYPES.Identifier &&
    callee.property.type === AST_NODE_TYPES.Identifier
  ) {
    return `${callee.object.name}.${callee.property.name}`;
  }
  return undefined;
}

function concatParts(node: TSESTree.Node): TSESTree.Node[] {
  if (node.type === AST_NODE_TYPES.BinaryExpression && node.operator === '+') {
    return [...concatParts(node.left), ...concatParts(node.right)];
  }
  return [node];
}

function staticText(node: TSESTree.Node): string | undefined {
  if (node.type === AST_NODE_TYPES.Literal && typeof node.value === 'string') return node.value;
  if (node.type === AST_NODE_TYPES.TemplateLiteral && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

function isStaticString(node: TSESTree.Node): boolean {
  return staticText(node) !== undefined;
}
