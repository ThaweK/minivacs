# Third-party notices

## vacs-data (dataset)

`ui/vacs-ids-ep.js` contains station and position IDs (and position frequencies) taken from the Polish dataset
(`dataset/EP`) of [vacs-project/vacs-data](https://github.com/vacs-project/vacs-data).

- The vacs-data **dataset** is licensed under
  [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (CC BY-NC-SA 4.0)](https://creativecommons.org/licenses/by-nc-sa/4.0/).
  (The `MIT OR Apache-2.0` licence in that repository covers only its tooling, not the dataset.)
- Changes: only the `id` fields of `stations.toml` and the `id` / `frequency` fields of `positions.toml` were
  extracted and converted to a JavaScript list used for suggestions in the settings view.
- As an adaptation of the dataset, **`ui/vacs-ids-ep.js` is distributed under CC BY-NC-SA 4.0** as well
  (attribution: the vacs-data contributors; non-commercial use only). This does not apply to the rest of this repository.

## vacs

vacs mini is an independent companion tool. It talks to [vacs](https://github.com/vacs-project/vacs)
through its documented Remote Control API and is not affiliated with or endorsed by the vacs project.
The vacs mini logo is an original design.
