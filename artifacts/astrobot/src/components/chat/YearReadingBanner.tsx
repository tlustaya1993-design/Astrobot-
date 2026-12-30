export default function YearReadingBanner() {
  return (
    <div
      className="year-2027-banner"
      style={{ backgroundImage: `url(${import.meta.env.BASE_URL}images/astro-2027-banner-bg.webp)` }}
    >
      <img
        src={`${import.meta.env.BASE_URL}images/mascot/new-year.png`}
        width={1292}
        height={1218}
        alt="Астробот в новогодней шапке с бенгальским огнём"
      />
      <h2>
        <span className="year-2027-banner-kicker">Твой прогноз на</span>
        <span className="year-2027-banner-year">2027</span>
      </h2>
    </div>
  );
}
