(async () => {
  const modelContext = document.modelContext ?? navigator.modelContext;
  const calc = window.Calc;
  const objectSchema = (properties = {}, required = []) => ({
    type: "object", properties, required, additionalProperties: false
  });
  const string = { type: "string", minLength: 1 };
  const idSchema = { ...string, description: "Expression ID from get_expressions." };
  const latexSchema = { ...string, description: "Desmos LaTeX without dollar delimiters." };
  const error = message => ({ error: message });
  const isText = value => typeof value === "string" && value.trim().length > 0;
  const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const register = (name, description, inputSchema, execute, readOnly = false) =>
      modelContext.registerTool({
        name, description, inputSchema, execute,
        ...(readOnly ? { annotations: { readOnlyHint: true } } : {})
      });

  const flag = { type: "boolean" };
  const text = { type: "string" };
  const numberOrLatex = { type: ["number", "string"] };
  const opacity = { ...numberOrLatex, minimum: 0, maximum: 1 };
  const choice = (...values) => ({ type: "string", enum: values });
  const domain = objectSchema({ min: numberOrLatex, max: numberOrLatex });
  const drawingStyle = {
    color: { ...text, pattern: "^#[0-9a-fA-F]{6}$" },
    hidden: flag,
    points: flag,
    lines: flag,
    lineStyle: choice("SOLID", "DASHED", "DOTTED"),
    lineWidth: numberOrLatex,
    lineOpacity: opacity,
    pointStyle: choice("POINT", "OPEN", "CROSS"),
    pointSize: numberOrLatex,
    pointOpacity: opacity,
    dragMode: choice("AUTO", "NONE", "X", "Y", "XY")
  };
  const writeFields = {
    expression: {
      ...drawingStyle,
      latex: { ...text, description: latexSchema.description },
      fill: flag,
      fillOpacity: opacity,
      label: text,
      showLabel: flag,
      labelSize: text,
      labelOrientation: choice("default", "above", "below", "left", "right"),
      secret: flag,
      sliderBounds: objectSchema({ ...domain.properties, step: numberOrLatex }),
      parametricDomain: domain,
      polarDomain: domain,
      playing: flag
    },
    table: {
      columns: {
        type: "array",
        minItems: 1,
        description: "Complete ordered column list. The first column supplies the independent values.",
        items: objectSchema({
          ...drawingStyle,
          dragMode: choice("NONE", "X", "Y", "XY"),
          latex: { ...text, description: "Column header variable or computed LaTeX expression." },
          values: {
            type: "array", items: numberOrLatex,
            description: "Explicit cells. Use an empty string for a blank cell. Omit for a computed column."
          }
        }, ["latex"])
      }
    },
    text: {
      text: { ...text, description: "Plain-text note contents. An empty string clears the note." }
    }
  };
  const itemType = {
    ...choice("expression", "table", "text"),
    description: "Use table for columns and text for a note. Omit to infer an existing item's type or create an equation."
  };
  const itemSchema = {
    ...objectSchema({
      id: { ...idSchema, description: "Existing item ID. Omit to create a new item." },
      type: itemType,
      ...writeFields.expression,
      ...writeFields.table,
      ...writeFields.text
    }),
    anyOf: ["id", "latex", "columns", "text"].map(key => ({ required: [key] }))
  };

  function checkValue(value, schema, path) {
    const kind = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
    if (![schema.type].flat().includes(kind)) throw new Error(`Invalid value for ${path}.`);
    if (schema.enum && !schema.enum.includes(value)) {
      throw new Error(`${path} must be one of: ${schema.enum.join(", ")}.`);
    }
    if (kind === "string" && (value.length < (schema.minLength ?? 0) ||
        (schema.pattern && !new RegExp(schema.pattern).test(value)))) {
      throw new Error(`Invalid format for ${path}.`);
    }
    if (kind === "number" && (!Number.isFinite(value) ||
        value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) {
      throw new Error(`${path} is outside the allowed numeric range.`);
    }
    if (kind === "array") {
      if (value.length < (schema.minItems ?? 0)) throw new Error(`${path} needs at least one item.`);
      value.forEach((item, i) => checkValue(item, schema.items, `${path}[${i}]`));
    }
    if (kind === "object") {
      for (const key of schema.required) {
        if (!Object.hasOwn(value, key)) throw new Error(`${path}.${key} is required.`);
      }
      for (const [key, entry] of Object.entries(value)) {
        if (!Object.hasOwn(schema.properties, key)) throw new Error(`${path}.${key} is unsupported.`);
        checkValue(entry, schema.properties[key], `${path}.${key}`);
      }
    }
  }

  function prepareItem(input, existing, path) {
    if (!isObject(input)) throw new Error(`${path} must be an object.`);
    const { id, type: requestedType, ...fields } = input;
    const current = id === undefined ? undefined : existing.get(id);
    if (id !== undefined && !current) throw new Error("Use an existing item ID or omit id to add an item.");
    const type = requestedType === undefined ? current?.type ?? "expression" : requestedType;
    if (!itemType.enum.includes(type)) throw new Error("Supported types are expression, table, and text.");
    if (current && current.type !== type) throw new Error("An existing item's type cannot be changed.");

    const requiredFields = type === "table" ? ["columns"] : type === "text" ? ["text"]
        : current ? [] : ["latex"];
    checkValue(fields, objectSchema(writeFields[type], requiredFields), path);
    if (Object.keys(fields).length === 0) throw new Error(`${path} has no fields to update.`);

    if (type === "table") {
      fields.columns = fields.columns.map(({ values, ...column }) => ({
        ...column,
        ...(values === undefined ? {} : { values: values.map(String) })
      }));
    }
    return { id: id ?? `webmcp_${crypto.randomUUID().replaceAll("-", "")}`, type, ...fields };
  }

  function writeItems(inputs, batch) {
    try {
      const existing = new Map(calc.getExpressions().map(row => [row.id, row]));
      const updates = inputs.map((item, i) => prepareItem(item, existing, batch ? `expressions[${i}]` : "item"));
      if (new Set(updates.map(row => row.id)).size !== updates.length) {
        return error("Each item ID may appear only once per batch.");
      }
      if (batch) calc.setExpressions(updates);
      else calc.setExpression(updates[0]);

      const saved = new Map(calc.getExpressions().map(row => [row.id, row]));
      const results = updates.map(({ id, type, ...fields }) => {
        const row = saved.get(id);
        if (row?.type !== type) return { id, ...error("Desmos did not store this item.") };
        const returnedKeys = Object.keys(fields);
        if (type === "expression" && !Object.hasOwn(fields, "latex")) returnedKeys.push("latex");
        return { id, type, ...Object.fromEntries(returnedKeys.map(key => [key, row[key]])) };
      });
      return batch ? results : results[0];
    } catch (cause) {
      return error(cause.message);
    }
  }

  const getViewport = () => {
    const { left, right, bottom, top } = calc.graphpaperBounds.mathCoordinates;
    return { left, right, bottom, top };
  };
  const viewportSchema = objectSchema({
    left: { type: "number" }, right: { type: "number" },
    bottom: { type: "number" }, top: { type: "number" }
  }, ["left", "right", "bottom", "top"]);

  const graphSettings = {
    showGrid: { type: "boolean" },
    polarMode: { type: "boolean" },
    showXAxis: { type: "boolean" },
    showYAxis: { type: "boolean" },
    xAxisNumbers: { type: "boolean" },
    yAxisNumbers: { type: "boolean" },
    polarNumbers: { type: "boolean" },
    xAxisLabel: { type: "string" },
    yAxisLabel: { type: "string" },
    xAxisScale: { type: "string", enum: ["linear", "logarithmic"] },
    yAxisScale: { type: "string", enum: ["linear", "logarithmic"] },
    degreeMode: { type: "boolean" },
    randomSeed: { type: "string" }
  };
  const getGraphSettings = () => Object.fromEntries(
      Object.keys(graphSettings).map(key => [key, calc.settings[key]])
  );

  function evaluateExpression({ latex }, { signal } = {}) {
    if (!isText(latex)) return error("Provide a nonempty LaTeX expression.");
    if (signal?.aborted) return error("Evaluation was canceled.");

    const helper = calc.HelperExpression({ latex: latex.trim() });
    return new Promise(resolve => {
      const numericObserver = "numericValue.webmcp";
      const listObserver = "listValue.webmcp";
      let finished = false;

      function finish(result) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        helper.unobserve(numericObserver);
        helper.unobserve(listObserver);
        signal?.removeEventListener("abort", cancel);
        resolve(result);
      }

      function readValue() {
        if (Number.isFinite(helper.numericValue)) {
          finish({ kind: "number", value: helper.numericValue });
        } else if (Array.isArray(helper.listValue)) {
          const value = Array.from(helper.listValue, item => Number.isFinite(item) ? item : null);
          finish({ kind: "list", value });
        }
      }

      function cancel() {
        finish(error("Evaluation was canceled."));
      }

      const timer = setTimeout(() => {
        finish(error("Desmos did not produce a finite number or numeric list within 5 seconds."));
      }, 5000);
      signal?.addEventListener("abort", cancel, { once: true });
      helper.observe(numericObserver, readValue);
      if (!finished) helper.observe(listObserver, readValue);
      readValue();
    });
  }

  await Promise.all([
    register("get_expressions", "Lists all items and their IDs, including equations, tables, notes, and folders.",
        objectSchema(), () => calc.getExpressions(), true),

    register("set_expression", "Creates or updates one equation, table, or text note.",
        itemSchema, input => writeItems([input], false)),

    register("new_random_seed", "Rerolls Desmos expressions that use random sampling.",
        objectSchema(), () => {
          calc.newRandomSeed();
          return { randomSeed: calc.settings.randomSeed };
        }),

    register("set_blank", "Resets the graph to a blank state, including the viewport and graph settings.",
        objectSchema({ allowUndo: { ...flag, default: true } }),
        ({ allowUndo = true } = {}) => {
          if (typeof allowUndo !== "boolean") return error("allowUndo must be a boolean.");
          calc.setBlank({ allowUndo });
          return { reset: true };
        }),

    register("remove_all_expressions", "Deletes all items from the expression list.",
        objectSchema(), () => {
          const items = calc.getExpressions().map(({ id }) => ({ id }));
          if (items.length) calc.removeExpressions(items);
          const remaining = new Set(calc.getExpressions().map(row => row.id));
          return { removed: items.filter(({ id }) => !remaining.has(id)).length };
        }),

    register("get_expression_analysis",
        "Returns the latest Desmos analysis for one math expression or all math expressions.",
        objectSchema({ id: idSchema }),
        ({ id } = {}) => {
          const expressions = calc.getExpressions().filter(row => row.type === "expression");
          const analysis = calc.expressionAnalysis;
          const readRow = row => ({
            id: row.id, latex: row.latex ?? "", analysis: analysis[row.id] ?? null
          });
          if (id === undefined) return expressions.map(readRow);
          const row = expressions.find(expression => expression.id === id);
          return row ? readRow(row) : error("No math expression has that ID.");
        }, true),

    register("get_viewport", "Returns the visible graph bounds in math coordinates.",
        objectSchema(), getViewport, true),

    register("set_viewport", "Pans or zooms the graph to the requested math bounds.",
        viewportSchema,
        ({ left, right, bottom, top }) => {
          if (![left, right, bottom, top].every(Number.isFinite) || left >= right || bottom >= top) {
            return error("Provide four finite bounds with left < right and bottom < top.");
          }
          calc.setMathBounds({ left, right, bottom, top });
          return getViewport();
        }),

    register("remove_expression", "Removes one expression-list item by ID.",
        objectSchema({ id: idSchema }, ["id"]),
        ({ id }) => {
          if (!calc.getExpressions().some(row => row.id === id)) {
            return error("No expression-list item has that ID.");
          }
          calc.removeExpression({ id });
          return calc.getExpressions().some(row => row.id === id)
              ? error("Desmos did not remove the item.")
              : { removedId: id };
        }),

    register("set_expressions", "Creates or updates several equations, tables, or text notes in one call.",
        objectSchema({
          expressions: { type: "array", minItems: 1, items: itemSchema }
        }, ["expressions"]),
        ({ expressions } = {}) => {
          if (!Array.isArray(expressions) || expressions.length === 0) {
            return error("Provide a nonempty expressions array.");
          }
          return writeItems(expressions, true);
        }),

    register("get_graph_settings", "Reads the graph's grid, axis, angle, and seed settings.",
        objectSchema(), getGraphSettings, true),

    register("update_graph_settings", "Changes the supplied grid, axis, angle, or seed settings.",
        { ...objectSchema(graphSettings), minProperties: 1 },
        changes => {
          const entries = Object.entries(changes ?? {});
          if (!entries.length) return error("Provide at least one graph setting.");
          for (const [key, value] of entries) {
            const schema = Object.hasOwn(graphSettings, key) && graphSettings[key];
            if (!schema || typeof value !== schema.type || (schema.enum && !schema.enum.includes(value))) {
              return error(`Invalid or unsupported graph setting: ${key}.`);
            }
          }
          calc.updateSettings(Object.fromEntries(entries));
          return getGraphSettings();
        }),

    register("evaluate_expression", "Evaluates LaTeX in the current graph without adding a visible row.",
        objectSchema({ latex: latexSchema }, ["latex"]), evaluateExpression, true),

    register("undo", "Steps backward in the calculator's undo history.",
        objectSchema(), () => { calc.undo(); return { action: "undo" }; }),

    register("redo", "Steps forward in the calculator's undo history.",
        objectSchema(), () => { calc.redo(); return { action: "redo" }; }),

    register("get_graph_state", "Returns an opaque snapshot for restoring this graph later.",
        objectSchema(), () => ({ state: calc.getState() }), true),

    register("restore_graph_state", "Replaces the current graph with a saved graph snapshot.",
        objectSchema({
          state: { type: "object", description: "The state value returned by get_graph_state." },
          allowUndo: { type: "boolean", default: true }
        }, ["state"]),
        ({ state, allowUndo = true }) => {
          if (!isObject(state) || typeof allowUndo !== "boolean") {
            return error("Provide a saved graph state object and an optional boolean allowUndo.");
          }
          try {
            calc.setState(state, { allowUndo });
            return { restored: true };
          } catch {
            return error("Desmos could not load the saved graph state.");
          }
        })
  ]);
})();
