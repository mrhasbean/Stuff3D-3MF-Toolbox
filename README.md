# Stuff3D 3MF Toolbox

Browser-based 3MF conversion, mixed filament preservation and intelligent mesh optimisation.

**v0.2.2 — source-order preservation for mixed colours.** This release targets the Sovol M1D (0.4 mm, native mixed-colour sublayers). It creates an unsliced project, **not print-ready G-code**. Inspect the resulting project in your own slicer before slicing or printing.

## Use

1. Open the [GitHub Pages app](https://mrhasbean.github.io/Stuff3D-3MF-Toolbox/) once Pages is enabled.
2. Drop in an editable, single-plate Bambu/Orca-family 3MF.
3. Select the bundled Sovol M1D profile or import a native M1D 3MF with the tested settings schema. Or select **Keep original printer · Optimise only** to preserve the source settings and layout.
4. For projects with mixed filaments, the original relative order of the physical filaments is preserved automatically; mapping is read-only. For solid-colour projects, manually match source filaments to destination tools if desired. Matching template colours are preferred by default for solid-colour projects. Unused tools retain native template colours. Exact branded material presets are preferred, with generic type-based fallback when no exact preset is present.
5. Optionally replace uniform face painting with direct part assignments and centre the model group on the shared printable area.
6. Convert and open the exported project in the M1D slicer. Review the printer profile, materials, per-part colours, gradients, scale, alignment and tool reach. Re-slice to regenerate previews.

The bundled reference uses the native M1D 0.01 mm minimum sublayer setting, seven physical tools, 0.24 mm draft process and PLA profiles. The supplied physical colours are examples; check your actual loaded spools. A destination project substitutes its native machine, process and filament settings, rather than copying Bambu-specific G-code or source machine settings. Custom destination profiles currently must follow the tested M1D schema; other destination printers are not yet supported. The bundled verified preset catalogue currently contains Generic PLA, eSUN PLA+ and Bambu PLA Basic. Other material types need a native M1D project containing the matching branded or generic preset; the app cannot inspect your locally installed slicer presets. You can import that native project without uploading it. Generic fallback uses the explicit material type, so PLA Silk/Matte recorded internally as PLA will use Generic PLA; refine this in your slicer if desired.

## What it does

- Reads ZIP32 project archives locally with native compression streams; no accounts, external dependencies, uploads or services.
- Detects source colours, material types, mixed definitions and gradient fields. Retains gradient direction, ranges, ratios, curves and per-part flags.
- Preserves source physical filament order whenever any virtual mixed filaments exist: changing the relative physical tool order can affect mixed sublayer appearance. Solid-colour projects retain manual mapping and automatic colour matching. The output re-indexes virtual mix components, destination filament arrays, self-indexed variants and flush matrices.
- Detects whole-face uniform colour painting. If the entire normal part is painted with a single colour it transfers that effective colour to the part assignment and removes paint attributes. Existing part assignments and genuinely unpainted portions are respected.
- Remaps both whole-triangle and nested subdivided colour painting. The original split geometry and every non-colour triangle attribute are preserved. Malformed paint streams and unsupported destination paint states are rejected.
- Exact branded native material presets first, then the verified generic material preset. Physical colours are preserved independently of preset choice.
- Optimisation-only mode keeps source printer, process, filament presets, model placement and custom layer metadata, while replacing uniform colour paint with direct part assignments. It also supports multi-plate projects with direct meshes/components.
- Preserves vertex coordinates, triangle indices, seam/support painting and original author attribution. Uses build placement transforms to optionally centre the model group and conservatively checks the common rectangular tool reach.
- Removes cached sliced G-code and stale slice metadata, uses destination machine commands and keeps original preview images until the slicer regenerates them.

## Limitations

- Early preview, not a production slicer. Native M1D slice previews have been verified for a uniform-painted vase and a genuinely painted model using 16 virtual gradients. Keeping the source tool order produced a much closer preview to Bambu Studio. Physical printed colour still needs print validation.
- Bambu/Orca project schema only, one plate when changing printers, millimetres, direct meshes/components, rectangular destination reach. Custom per-layer commands and layer configuration ranges are preserved in optimisation-only mode but rejected when changing printers. Material-resource triangles and ambiguous mesh references are rejected.
- Source and destination paint colour states up to 64 are encoded using the current Bambu Studio extended-nibble format, including nested subdivisions. Destination painted slots 19–23 have been observed working in an M1D slice preview. Above slot 17 the exporter still warns because support across slicer versions and higher slots is not fully verified. Check all painted colours in the native slicer.
- Mixed filament resizes use native target slot/variant exemplars and destination flushing settings. The source display swatches are retained; actual printed colours depend on physical materials and the slicer's mixing implementation.
- Bed clearance checks are conservative geometry bounds, not collision simulation or printability guarantees.
- No mesh simplification yet. Planned choices: None, High quality, Balanced, Aggressive, with protected paint boundaries and seam data.
- ZIP32 only; archives up to 512 MiB on disk, individual unpacked members up to 512 MiB, total declared unpacked data up to 1 GiB. Browser memory may impose a lower practical limit.

## Development

No build step. Serve the repository root over HTTP, for example:

    python3 -m http.server 8000

Open http://localhost:8000 in a current browser with raw-deflate CompressionStream and DecompressionStream support. Run regression tests with Node.js 22+:

    node --test test/converter.test.mjs

Private source/test models are deliberately excluded. The public tests construct their own tiny tetrahedron projects and exercise profile resizing, remapping, uniform colour optimisation, nested paint remapping, preset selection, unchanged-profile optimisation, malformed painted data rejection and export validity.

### Roadmap

- Validate native slicing and printed gradients using the M1D.
- Add quality-driven mesh simplification with None, High quality, Balanced and Aggressive options.
- Add Snapmaker U1/Snorca using a native verified project after the M1D workflow is validated.

MIT — see LICENSE.

Paint stream format references (independent implementation): [BambuStudio TriangleSelector](https://github.com/bambulab/BambuStudio/blob/master/src/libslic3r/TriangleSelector.cpp), [BambuStudio Model](https://github.com/bambulab/BambuStudio/blob/master/src/libslic3r/Model.cpp), [OrcaSlicer TriangleSelector](https://github.com/OrcaSlicer/OrcaSlicer/blob/main/src/libslic3r/TriangleSelector.cpp).
