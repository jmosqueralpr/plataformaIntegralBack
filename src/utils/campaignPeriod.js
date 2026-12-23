function getCurrentCampaignStartYear(date = new Date()) {
  const dateParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric'
  }).formatToParts(date);
  const year = Number(dateParts.find((part) => part.type === 'year').value);

  return year - 1;
}

function formatCampaignYearLabel(year) {
  const startYear = Number(year);
  const shortStartYear = String(startYear).slice(-2);
  const shortEndYear = String((startYear + 1) % 100).padStart(2, '0');

  return `${shortStartYear}/${shortEndYear}`;
}

module.exports = {
  getCurrentCampaignStartYear,
  formatCampaignYearLabel
};
