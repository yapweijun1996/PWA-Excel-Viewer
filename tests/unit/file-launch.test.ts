import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { HomeView } from '../../src/components/home/home-view';
import { session } from '../../src/core/session';
import { pwaService } from '../../src/services/pwa-service';
import { workerClient } from '../../src/services/worker-client';
import { SheetJSAdapter } from '../../src/worker/sheetjs-adapter';

class LaunchParams {
  get files() {
    return this.handles;
  }

  constructor(private handles: { getFile: () => Promise<File> }[]) {}
}

function deliverOnLaunch(file: File) {
  const getFile = vi.fn(async () => file);
  const launch = new LaunchParams([{ getFile }]);
  vi.stubGlobal('LaunchParams', LaunchParams);
  vi.stubGlobal('launchQueue', {
    setConsumer: (consumer: (params: LaunchParams) => Promise<void>) => consumer(launch),
  });
  return getFile;
}

async function readFile(file: File): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

describe('File Handling API import', () => {
  beforeAll(() => {
    document.body.appendChild(new HomeView().getElement());
  });

  beforeEach(() => {
    session.setWorkbook(null);
    window.history.replaceState(null, '', '#/');
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.querySelector('.toast-container')?.remove();
  });

  it('opens a synthetic XLSX from the launch queue and navigates to the viewer', async () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Fixture marker']]), 'Example');
    const buffer: ArrayBuffer = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
    const file = new File([buffer], 'synthetic.xlsx');
    const adapter = new SheetJSAdapter();
    const openWorkbook = vi.spyOn(workerClient, 'openWorkbook').mockImplementation(async (input) => {
      if (!(input instanceof File)) throw new Error('Expected a File from the launch queue');
      return adapter.open(await readFile(input), input.name, input.size);
    });
    const getFile = deliverOnLaunch(file);

    pwaService.init();

    await vi.waitFor(() => {
      expect(location.hash).toBe('#/viewer');
      expect(session.workbook).toMatchObject({
        filename: 'synthetic.xlsx',
        sheets: [{ name: 'Example' }],
      });
    });
    expect(getFile).toHaveBeenCalledOnce();
    expect(openWorkbook).toHaveBeenCalledExactlyOnceWith(file, expect.any(Function));
    expect(adapter.getCell(0, 0, 0)?.v).toBe('Fixture marker');
  });

  it('uses the existing validation for unsupported files from the launch queue', async () => {
    const openWorkbook = vi.spyOn(workerClient, 'openWorkbook');
    deliverOnLaunch(new File(['Synthetic text'], 'unsupported.txt'));

    pwaService.init();

    await vi.waitFor(() => expect(document.querySelector('.toast')).not.toBeNull());
    expect(openWorkbook).not.toHaveBeenCalled();
    expect(session.workbook).toBeNull();
    expect(location.hash).toBe('#/');
  });
});
