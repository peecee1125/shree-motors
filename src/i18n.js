const STRINGS = {
  appName: ['Shree Motors', 'श्री मोटर्स'],
  addBill: ['Add Bill', 'बिल जोड़ें'],
  findBills: ['Find Bills', 'बिल खोजें'],
  carNumber: ['Car number', 'गाड़ी नंबर'],
  carNumberHint: ['Example: MH12AB1234', 'उदाहरण: MH12AB1234'],
  billPhotos: ['Bill photos', 'बिल की फ़ोटो'],
  takePhoto: ['Take photo', 'फ़ोटो खींचें'],
  takeNextPhoto: ['Next page', 'अगला पेज'],
  chooseGallery: ['From gallery', 'गैलरी से'],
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
  close: ['✕ Close', '✕ बंद करें'],
  prevPage: ['‹ Previous', '‹ पिछला'],
  nextPage: ['Next ›', 'अगला ›'],
  pageOf: ['Page {n} of {total}', 'पेज {n} / {total}'],
  zoomHelp: ['Pinch with two fingers to zoom.', 'बड़ा करने के लिए दो उंगलियों से फैलाएँ।'],
  dupQuestion: ['This car already has a bill for this date.', 'इस गाड़ी का इस तारीख का बिल पहले से है।'],
  dupExplain: ['Save this one too?', 'क्या यह भी सेव करना है?'],
  saveAnyway: ['Yes, save it', 'हाँ, सेव करें'],
  backup: ['Backup', 'बैकअप'],
  backupNow: ['Back up now', 'अभी बैकअप लें'],
  backupHelp: ['A backup is made automatically every night. You can also make one now.', 'हर रात अपने आप बैकअप बनता है। आप अभी भी बना सकते हैं।'],
  lastBackups: ['Latest backups', 'हाल के बैकअप'],
  noBackups: ['No backups yet.', 'अभी कोई बैकअप नहीं है।'],
  restoreHelp: ['To restore a backup, ask the person who set up the app.', 'बैकअप वापस लाने के लिए ऐप सेट करने वाले व्यक्ति से कहें।'],
  backupKind_auto: ['Automatic', 'अपने आप'],
  backupKind_manual: ['Manual', 'हाथ से'],
  'backupKind_before-restore': ['Before restore', 'रिस्टोर से पहले'],
  msg_saved: ['Bill saved ✔', 'बिल सेव हो गया ✔'],
  msg_updated: ['Car number changed ✔', 'गाड़ी नंबर बदल गया ✔'],
  msg_deleted: ['Bill deleted', 'बिल हटा दिया गया'],
  msg_backup_done: ['Backup done ✔', 'बैकअप हो गया ✔'],
  err_password: ['Wrong password. Try again.', 'गलत पासवर्ड। फिर से कोशिश करें।'],
  err_locked: ['Too many tries. Wait 15 minutes.', 'बहुत ज़्यादा कोशिशें। 15 मिनट रुकें।'],
  err_reg: ['Please type a correct car number.', 'सही गाड़ी नंबर लिखें।'],
  err_photo: ['Please add at least one photo of the bill.', 'बिल की कम से कम एक फ़ोटो जोड़ें।'],
  err_photo_type: ['Only photos can be uploaded.', 'सिर्फ़ फ़ोटो ही अपलोड हो सकती है।'],
  err_photo_size: ['A photo is too large.', 'एक फ़ोटो बहुत बड़ी है।'],
  err_photo_count: ['Too many photos for one bill.', 'एक बिल के लिए बहुत ज़्यादा फ़ोटो।'],
  err_date: ['Bill date is not correct.', 'बिल की तारीख सही नहीं है।'],
  err_short: ['Type at least 4 letters or digits.', 'कम से कम 4 अक्षर या अंक लिखें।'],
  err_timeout: ['Upload is taking too long. Check internet and press Save again.', 'अपलोड में बहुत समय लग रहा है। इंटरनेट देखें और फिर से सेव दबाएँ।'],
  err_backup: ['Backup failed. Please tell the person who set up the app.', 'बैकअप नहीं हुआ। ऐप सेट करने वाले व्यक्ति को बताएँ।'],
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
    ['remove', 'pageN', 'takePhoto', 'takeNextPhoto', 'saving', 'saveBill', 'err_photo', 'err_reg', 'err_network', 'err_photo_count', 'err_photo_type', 'err_photo_size', 'err_date',
      'err_timeout', 'dupQuestion', 'dupExplain', 'saveAnyway', 'cancel']
      .map((k) => [k, t(k, { n: '{n}' })])
  );
}
