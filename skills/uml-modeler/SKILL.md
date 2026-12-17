---
name: uml-modeler
description: Create or reopen UML class, sequence, use-case and activity diagrams or ERD diagrams with the OMP UML Modeler plugin. Use when a user asks to model, edit, or review these diagrams, entities, or their relationships.
---

# UML Modeler

Use the plugin tools to create or open a diagram. Do not write XMI by hand.

## Choose the tool

| Diagram | Create | Open an existing plugin XMI |
| --- | --- | --- |
| Classes, interfaces, operations | `uml_class_diagram` | `open_uml_class_diagram` |
| Ordered messages between participants | `uml_sequence_diagram` | `open_uml_sequence_diagram` |
| Actors and use cases | `uml_use_case_diagram` | `open_uml_use_case_diagram` |
| Workflows and flowcharts | `uml_activity_diagram` | `open_uml_activity_diagram` |
| Database entities and cardinalities | `uml_erd_diagram` | `open_uml_erd_diagram` |

Use a class diagram for a design involving several classes and their relationships. Do not create one for a local question about a single implementation. Open tools accept only this plugin's XMI format.

## Workflow

1. Inspect the relevant project code and existing models. Preserve existing meaning.
2. Select the matching open tool if the user requests an existing plugin XMI. Pass its project-relative `path`.
3. To revise an existing diagram, use the model and revision returned by the open tool. Preserve unrelated content and call `update_uml_diagram` with the same project-relative `path`, the returned `revision`, and the complete revised `model` as JSON. This opens a proposal without writing the XMI. If the file changed before the proposal, reopen it. At confirmation non-conflicting changes are merged; conflicts require a new proposal. Cancel pending proposals in the editor or with `cancel_uml_diagram_update` using their path and revision.
4. For a new diagram, construct a model from the shapes below. Call the matching create tool with `model` as a JSON-encoded string. An optional `path` must be project-relative and end in `.xmi`.
5. Check the destination before creating a model. Create tools write the initial XMI before the editor opens and reject existing files. Use the update workflow for existing files.
6. Give the user the returned local editor URL and file path. The URL works only while the host session is running.
7. Wait for the user to confirm in the editor. Do not call the model approved before confirmation. After confirmation, use the saved XMI as the source of truth.

The default path is under `docs/uml/`. Sequence, use-case, and ERD defaults include their diagram type in the filename. A model needs a non-empty title, unique non-empty item names, and at least one item. Relationship endpoints must name existing items.

## Model shapes

Pass each object below as the JSON string in the `model` parameter. Empty relationship and message arrays are valid. Add only facts supported by the project or the user.

### Class diagram

```json
{"title":"Account model","elements":[{"kind":"class","name":"Account","visibility":"public","attributes":[{"name":"id","type":"UUID","visibility":"private"}],"operations":[]}],"relationships":[]}
```

Element `kind` is `class`, `interface`, or `enumeration`. A class or interface needs `attributes` and `operations` arrays. An enumeration needs a `literals` array. Visibility is `public`, `protected`, `private`, or `package`. An operation needs `name`, `visibility`, and `parameters`; parameters need `name` and `type` and may have `direction` (`in`, `out`, or `inout`). Optional fields include attribute `multiplicity`, `isStatic`, and `isReadOnly`; operation `returnType` and `isStatic`.

Relationship `kind` is `generalization`, `realization`, `association`, `aggregation`, `composition`, or `dependency`. Each relationship needs `source` and `target`. It may have `name`, `sourceMultiplicity`, and `targetMultiplicity`. Multiplicity uses values such as `1`, `0..1`, or `0..*`. Generalization requires matching classifier kinds. Realization requires a class source and an interface target.

### Sequence diagram

```json
{"diagramType":"sequence","title":"Sign in","participants":[{"kind":"actor","name":"User"},{"kind":"lifeline","name":"Service"}],"messages":[{"kind":"sync","from":"User","to":"Service","name":"sign in"}]}
```

Participant `kind` is `actor` or `lifeline`. Message `kind` is `sync`, `async`, `reply`, `create`, or `delete`. Messages are ordered. Each message needs non-empty `name`, `from`, and `to`.

The `messages` array can also contain frames. A frame has an `id`, a `kind` of `alt`, `opt`, `loop`, or `par`, a `covered` array of participant names, and an `operands` array. Each operand has a `guard` and a `messages` array, which may contain messages and nested frames. An `alt` has at least two operands, with `else` as its last guard; `opt` and `loop` have one guarded operand; `par` has at least two operands. Optional `bounds` give the frame's `x`, `y`, `width`, and `height`.

An optional `activations` array contains `{ "id": "...", "participant": "...", "start": "...", "end": "..." }` objects; `start` and `end` identify ordered messages involving that participant. Supply unique XML-safe IDs for referenced messages, frames, and activations. Legacy messages without IDs remain accepted.

### Use-case diagram

```json
{"diagramType":"use-case","title":"Checkout","elements":[{"kind":"actor","name":"Customer"},{"kind":"usecase","name":"Place order"}],"relationships":[{"kind":"association","source":"Customer","target":"Place order"}]}
```

Element `kind` is `actor` or `usecase`. Relationship `kind` is `association`, `include`, `extend`, or `generalization`. Each relationship needs distinct `source` and `target`. Include and extend require two use cases. Generalization requires matching element kinds. Relationships may have a `name`.

### Activity diagram

```json
{"diagramType":"activity","title":"Order workflow","nodes":[{"kind":"initial","name":"Start"},{"kind":"action","name":"Validate order"},{"kind":"final","name":"End"}],"edges":[{"source":"Start","target":"Validate order"},{"source":"Validate order","target":"End"}]}
```

Node `kind` is `initial`, `action`, `decision`, `merge`, `fork`, `join`, or `final`. Each node needs a unique `name`. Each edge needs `source` and `target`; an optional `guard` describes its condition.

### ERD

```json
{"diagramType":"erd","title":"Orders","entities":[{"name":"Customer","fields":[{"name":"id","type":"UUID","isPrimaryKey":true}]},{"name":"Order","fields":[{"name":"customer_id","type":"UUID","isForeignKey":true,"comment":"Customer reference"}]}],"relationships":[{"kind":"one-to-many","source":"Customer","target":"Order"}]}
```

Each entity needs `name` and a `fields` array. Optional entity properties are `description` and `size` (an object with positive `width` and `height` numbers). Each field needs `name` and `type`. Optional field properties are `comment`, `isPrimaryKey`, `isForeignKey`, and `nullable`. Optional `groups` are objects with a unique `name` and a `members` array of entity names; groups are visual and do not change relationship semantics. Relationship `kind` is `one-to-one`, `one-to-many`, `many-to-one`, or `many-to-many`. Each relationship needs distinct `source` and `target`; `name` is optional. Cardinality is expressed from source to target.

## Comments and positions

Class and ERD models can contain `comments`: an array of objects with non-empty `id` and `body`. An optional `annotatedElements` array names the attached classes or entities. ERD fields can also have a `comment` string.

Models may contain a `layout` object keyed by item name. Values are objects with non-negative finite `x` and `y` numbers. For class and ERD comments, use `comment:<id>` as the key. Use positions only when the user requests a layout or an existing model supplies one.
