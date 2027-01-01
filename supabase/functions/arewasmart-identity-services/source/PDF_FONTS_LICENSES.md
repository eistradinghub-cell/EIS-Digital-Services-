# Bundled NIN PDF fonts

The NIN slip PDF renderer embeds these font files so customer PDFs do not rely on fonts installed on a device:

- Roboto Regular — Apache License 2.0. Source: https://github.com/PolymerElements/font-roboto-local
- Lato Regular — SIL Open Font License 1.1. Source: https://github.com/google/fonts/tree/main/ofl/lato
- Montserrat Regular — SIL Open Font License 1.1. Source: https://github.com/JulietaUla/Montserrat
- Merriweather Regular — SIL Open Font License 1.1. Source: https://github.com/SorkinType/Merriweather

The renderer synthesizes a restrained bold weight for these regular faces. OCR-B remains separately bundled under its existing license. Helvetica, Times and Courier are jsPDF's standard PDF font families.
