# OMP UML Modeler

An interactive UML 2.5 class, sequence, use-case, activity, and ERD diagram editor for [OMP](https://github.com/oh-my-pi/oh-my-pi). It runs entirely on the local machine and uses no CDN or external network service.

## Install from a clone

From the repository root:

```sh
omp plugin link --scope user "$PWD"
```

The bundled `uml-modeler` skill is discovered with the plugin. Restart OMP after linking so it discovers the extension and skill.

## Use

The extension provides twelve tools:

- `uml_class_diagram` and `open_uml_class_diagram` create and reopen class models.
- `uml_sequence_diagram` and `open_uml_sequence_diagram` create and reopen sequence models.
- `uml_use_case_diagram` and `open_uml_use_case_diagram` create and reopen use-case models.
- `uml_activity_diagram` and `open_uml_activity_diagram` create and reopen activity diagrams.
- `uml_erd_diagram` and `open_uml_erd_diagram` create and reopen entity-relationship models.
- `update_uml_diagram` proposes changes to an existing model using the revision returned by an open tool. It opens a separate editor for review and writes the XMI only after confirmation. Non-conflicting concurrent changes are merged on confirmation; conflicting changes require a new proposal.
- `cancel_uml_diagram_update` cancels pending proposals for a file and revision. Proposals can also be cancelled in the editor.

Class diagrams support classes, interfaces, enumerations, all supported relationship kinds, comments, multiplicities, attributes, and operations. Sequence diagrams support actors, lifelines, synchronous, asynchronous, reply, create, and delete messages, execution activations, and nested `alt`, `opt`, `loop`, and `par` frames. Use-case diagrams support actors, use cases, associations, includes, extensions, and generalizations. ERD diagrams support named entity groups, entities with descriptions and adjustable sizes, typed fields, field comments, standalone comments, primary and foreign keys, nullable fields, and 1:1, 1:N, N:1, and N:M cardinality relationships. Drag diagram elements to place them. **Write XMI** persists canonical XML and forwards the complete model to OMP as a user message. The editor downloads diagrams as SVG, PNG, or JPEG.

Class, sequence, and use-case semantic data stays in standard UML 2.5 XMI. ERD entities use UML classes, fields use UML properties, and relationships use UML associations. ERD cardinality types and key flags, along with manual positions, are stored in the `omp-uml-modeler` XMI extension. Tools that discard XMI extensions preserve ERD entities and UML associations but may discard ERD-specific metadata and positions.

## Examples

The checkout examples exercise every relationship kind supported by their diagram type:

- [`examples/checkout-sequence.xmi`](examples/checkout-sequence.xmi) follows checkout from the customer through payment and order services.
- [`examples/checkout-fragments-sequence.xmi`](examples/checkout-fragments-sequence.xmi) shows payment alternatives, an optional notification, and an activation.
- [`examples/checkout-use-case.xmi`](examples/checkout-use-case.xmi) connects shopper roles to checkout use cases.
- [`examples/checkout-erd.xmi`](examples/checkout-erd.xmi) provides editable checkout entities, primary and foreign keys, and all four ERD cardinality types.

Open them with `open_uml_sequence_diagram`, `open_uml_use_case_diagram`, or `open_uml_erd_diagram`, respectively, passing the repository-relative path.

## Development

[Bun](https://bun.sh/) is the only development requirement.

```sh
bun test tests/*.test.ts
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

## License

[MIT](LICENSE)
