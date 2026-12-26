const STRINGS = {
  appName: ['Shree Motors', 'श्री मोटर्स'],
  addBill: ['Add Bill', 'बिल जोड़ें'],
  findBills: ['Find Bills', 'बिल खोजें'],
  carNumber: ['Car number', 'गाड़ी नंबर'],
  carNumberHint: ['Example: MH12AB1234', 'उदाहरण: MH12AB1234'],
  billPhotos: ['Bill photos', 'बिल की फ़ोटो'],
  addPhoto: ['Add photo', 'फ़ोटो जोड़ें'],
  addAnotherPage: ['Add another page', 'एक और पेज जोड़ें'],
  photoHelp: ['Take a photo or choose from gallery. Add one photo per page.', 'फ़ोटो खींचें या गैलरी से चुनें। हर पेज की एक फ़ोटो।'],
  remove: ['Remove', 'हटाएँ'],
  pageN: ['Page {n}', 'पेज {n}'],
  billDateOptional: ['Bill date (optional)', 'बिल की तारीख (ज़रूरी नहीं)'],
  billDateHelp: ['Leave empty to use today’s upload date.', 'खाली छोड़ें तो आज की तारीख लगेगी।'],
  saveBill: ['Save Bill', 'बिल सेव करें'],
  saving: ['Saving… please wait', 'सेव हो रहा है… रुकिए'],
  searchLabel: ['Car number or last 4 digits', 'गाड़ी नंबर या आख़िरी 4 अंक'],
  search: ['Search', 'खोजें'],
  noResults: ['No bills found for {q}', '{q} के लिए कोई बिल नहीं मिला'],
  carsFound: ['Cars found', 'मिली गाड़ियाँ'],
  recentBills: ['Recently added', 'हाल ही में जोड़े गए'],
  billsCount: ['{n} bill(s)', '{n} बिल'],
  pagesCount: ['{n} page(s)', '{n} पेज'],
  lastBill: ['Last bill: {d}', 'आख़िरी बिल: {d}'],
  billDate: ['Bill date', 'बिल की तारीख'],
  uploadedOn: ['Uploaded', 'अपलोड'],
  allBillsFor: ['All bills: {reg}', 'सभी बिल: {reg}'],
  addBillFor: ['Add bill for {reg}', '{reg} का बिल जोड़ें'],
  tapToZoom: ['Tap a photo to see it full size.', 'बड़ा देखने के लिए फ़ोटो पर टैप करें।'],
  changeNumber: ['Change car number', 'गाड़ी नंबर बदलें'],
  newCarNumber: ['Correct car number', 'सही गाड़ी नंबर'],
  saveChange: ['Save change', 'बदलाव सेव करें'],
  deleteBill: ['Delete bill', 'बिल हटाएँ'],
  deleteQuestion: ['Delete this bill?', 'क्या यह बिल हटाना है?'],
  deleteExplain: ['It will no longer show in search.', 'यह बिल खोज में नहीं दिखेगा।'],
  yesDelete: ['Yes, delete', 'हाँ, हटाएँ'],
  cancel: ['Cancel', 'रद्द करें'],
  back: ['Back', 'वापस'],
  home: ['Home', 'होम'],
  signIn: ['Sign in', 'लॉग इन करें'],
  password: ['Password', 'पासवर्ड'],
  showPassword: ['Show password', 'पासवर्ड दिखाएँ'],
  signOut: ['Sign out', 'लॉग आउट'],
  otherLang: ['हिंदी', 'English'],
  notFound: ['Not found', 'नहीं मिला'],
  msg_saved: ['Bill saved ✔', 'बिल सेव हो गया ✔'],
  msg_updated: ['Car number changed ✔', 'गाड़ी नंबर बदल गया ✔'],
  msg_deleted: ['Bill deleted', 'बिल हटा दिया गया'],
  err_password: ['Wrong password. Try again.', 'गलत पासवर्ड। फिर से कोशिश करें।'],
  err_locked: ['Too many tries. Wait 15 minutes.', 'बहुत ज़्यादा कोशिशें। 15 मिनट रुकें।'],
  err_reg: ['Please type a correct car number.', 'सही गाड़ी नंबर लिखें।'],
  err_photo: ['Please add at least one photo of the bill.', 'बिल की कम से कम एक फ़ोटो जोड़ें।'],
  err_photo_type: ['Only photos can be uploaded.', 'सिर्फ़ फ़ोटो ही अपलोड हो सकती है।'],
  err_photo_size: ['A photo is too large.', 'एक फ़ोटो बहुत बड़ी है।'],
  err_photo_count: ['Too many photos for one bill.', 'एक बिल के लिए बहुत ज़्यादा फ़ोटो।'],
  err_date: ['Bill date is not correct.', 'बिल की तारीख सही नहीं है।'],
  err_short: ['Type at least 4 letters or digits.', 'कम से कम 4 अक्षर या अंक लिखें।'],
  err_network: ['Could not save. Check internet and try again.', 'सेव नहीं हुआ। इंटरनेट देखें और फिर से कोशिश करें।'],
};

export const LANGS = ['en', 'hi'];

export function translator(lang) {
  const idx = lang === 'hi' ? 1 : 0;
  return (key, vars = {}) => {
    const entry = STRINGS[key];
    if (!entry) return key;
    return entry[idx].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
  };
}

export const hasKey = (key) => Object.hasOwn(STRINGS, key);

// Strings the browser script needs, embedded into the Add Bill page.
export function clientStrings(t) {
  return Object.fromEntries(
    ['remove', 'pageN', 'addPhoto', 'addAnotherPage', 'saving', 'saveBill', 'err_photo', 'err_reg', 'err_network', 'err_photo_count', 'err_photo_type', 'err_photo_size', 'err_date']
      .map((k) => [k, t(k, { n: '{n}' })])
  );
}
