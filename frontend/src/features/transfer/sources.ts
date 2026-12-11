/**
 * Where a lab's data can come from. Names are plain text and belong to their owners: no logos, screens or wording
 * are copied, and LabOS never signs in to the other app. The lab exports its own data there and opens the file here.
 */
export interface TransferSource { id: string; name: string; steps: string[]; notebook?: string }

const ASK = 'Cannot find an export button? Ask that app’s support for a CSV or Excel copy of your lab’s data.';
const ANY_NOTES = 'Add PDF, HTML, text or Markdown files.';

export const SOURCES: TransferSource[] = [
  { id: 'genemod', name: 'Genemod', steps: ['Open Inventory, then Repository. Export the Freezers list and the Consumables list.', 'Open Orders and press Export.', ASK], notebook: 'Save each notebook page as a PDF, then add those files here.' },
  { id: 'quartzy', name: 'Quartzy', steps: ['Open the Inventory module and choose Export Inventory.', 'Pick the whole lab’s inventory, then Export File. You get an Excel file.', 'Export your past requests too, if you want your order history.'] },
  { id: 'labarchives', name: 'LabArchives', steps: ['Open Inventory and export the whole inventory. The Excel file has one tab per item type; LabOS reads every tab.'], notebook: 'Use Notebook to PDF, or make an offline notebook (HTML pages), then add those files here.' },
  { id: 'benchling', name: 'Benchling', steps: ['Open the Registry or Inventory and filter to one schema at a time.', 'Select the rows and export them as a spreadsheet. Repeat for each schema.', ASK], notebook: 'Export entries as PDF, then add those files here.' },
  { id: 'freezerpro', name: 'FreezerPro', steps: ['List all your samples with their freezer, box and position.', 'Export the list to CSV or Excel.', ASK] },
  { id: 'elabnext', name: 'eLabNext / eLabJournal', steps: ['Open the Inventory Browser or Advanced Search.', 'Tick the samples, then export them. You get a CSV file with the columns of your current view.'], notebook: 'Export experiments as PDF, then add those files here.' },
  { id: 'scinote', name: 'SciNote', steps: ['Open an inventory and select all items with the checkbox.', 'Export them, and repeat for each inventory.'], notebook: 'Export your project reports as PDF, then add those files here.' },
  { id: 'labguru', name: 'Labguru', steps: ['Open each collection you use and export its list to Excel or CSV.', ASK], notebook: 'Save experiments as PDF, then add those files here.' },
  { id: 'labcollector', name: 'LabCollector', steps: ['Clear any filters, then search the module so all your records are listed.', 'Export the results to CSV or Excel.'] },
  { id: 'labstep', name: 'Labstep', steps: ['Open your inventory and export the items. The CSV link arrives by email.'], notebook: 'Save experiments as PDF, then add those files here.' },
  { id: 'scispot', name: 'Scispot', steps: ['Open each sheet of records and export it to CSV or Excel.', ASK] },
  { id: 'spreadsheet', name: 'Excel or Google Sheets', steps: ['Excel: use your file as it is (.xlsx, .xls or .csv).', 'Google Sheets: File, Download, Microsoft Excel (.xlsx).', 'Keep the column headings above the data.'], notebook: ANY_NOTES },
  { id: 'other', name: 'Another app', steps: ['Export your lists to CSV or Excel. Most lab apps can do this.', ASK], notebook: ANY_NOTES },
];

export const DISCLAIMER = 'App names belong to their owners. LabOS is not affiliated with, or endorsed by, any of them.';
