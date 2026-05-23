
I’ll frame this as a research-database blueprint, not a stock-picking screen: observable variables, how to store them, and how to label outcomes for later winner-versus-loser analysis.
.

Academic evidence supports studying momentum and volume-confirmed momentum: Jegadeesh and Titman’s classic momentum work found that past winners often continued outperforming over intermediate horizons, while Lee and Swaminathan found that past trading volume can help explain the magnitude and persistence of price momentum. 
 For filings, SEC resources are especially useful because 10-Ks and 10-Qs describe business results, risks, and management’s discussion, while EDGAR full-text search can be used to search filing language over time. 

1. Core signal categories
For AI-related small caps, the best research signals usually fall into these buckets:

Category	What it tells you	Why it matters before large moves
Price behavior	Whether buyers are repricing the stock	Large moves often start with relative strength, breakouts, or high close-location days
Volume / accumulation	Whether demand is persistent or one-off	Sustained volume is usually more meaningful than a single spike
Volatility / compression	Whether the stock is coiling before expansion	Quiet bases can precede sharp repricing when a catalyst appears
Relative strength	Whether the stock is outperforming SPY, QQQ, or its theme group	Strength during weak markets can indicate unusual demand
Liquidity / share structure	How easily price can move	Low float plus rising demand can create violent moves, but also manipulation risk
Short interest	Bearish positioning and squeeze potential	High short interest can amplify moves, but short data is delayed and imperfect; FINRA says firms report short interest twice monthly. 
Dilution / financing risk	Whether rallies may be used to raise capital	Small companies often need funding; shelf registrations, ATMs, warrants, and convertibles can cap rallies
Fundamental acceleration	Whether the business is improving	AI “story” stocks need evidence of revenue, bookings, margins, backlog, or customer growth
Catalysts / narrative emergence	Whether the market has a reason to reprice	AI infrastructure, data center, power, cooling, software, defense, robotics, and enterprise-AI themes can drive sudden attention
SEC filing language	Whether management’s disclosures are changing	Repeated new language around demand, backlog, customers, AI, or financing can be converted into structured tags
2. Price movement signals
Track price at multiple horizons, not just the day of a move.

Core fields:

Signal	Formula / field	Interpretation
1-day return	(close_t / close_t-1) - 1	Measures immediate repricing
5-day return	One trading week	Captures short bursts
20-day return	About one month	Captures early trend development
60-day return	About one quarter	Useful for intermediate momentum
90-day return	Roughly one earnings cycle	Useful for larger theme rotations
Distance from 20-day high	close / 20d_high - 1	Close to high = strength; far below = lagging
Distance from 50-day high	close / 50d_high - 1	Helps identify sustained strength
Distance from 52-week high	close / 252d_high - 1	Useful but dangerous without context
Breakout flag	close > prior 20d/50d/252d high	Potential new demand regime
Gap-up %	open / prior_close - 1	Catalyst repricing
Close location value	(close - low) / (high - low)	Close near high shows strong finish
Intraday fade	(close - high) / high or close < open after gap	Measures failed demand
Signals that often show strength:

Stronger pattern	Why it matters
Breakout on high dollar volume	Price and participation confirm each other
Gap-up that closes near the high	Buyers accepted the higher price
Multiple higher closes after news	Suggests sustained demand, not just reaction
Rising while QQQ or sector ETF is weak	Indicates stock-specific demand
New 20/50/252-day high after long base	Potential regime change
Signals that may show exhaustion:

Riskier pattern	Why it may fail
Huge gap-up followed by close near low	Supply overwhelmed early demand
1-day vertical move after long prior run	Late buyers may be chasing
Breakout with weak dollar volume	Move may not be institutionally meaningful
Multiple upper wicks	Sellers repeatedly appear at higher prices
Price near 52-week high but fundamentals weak	“High” alone is not a thesis
3. Volume and accumulation signals
For small AI stocks, volume is one of the most important categories because sudden narrative attention can show up before fundamentals are fully visible.

Track:

Signal	Formula / field	Why useful
Volume vs 30-day average	volume / avg_volume_30d	Detects abnormal activity
Volume vs 90-day average	volume / avg_volume_90d	Reduces noise from recent spikes
Dollar volume	close * volume	More useful than share volume alone
Volume acceleration	avg_volume_5d / avg_volume_20d	Detects sustained attention
High-volume days in last 10/20/60 sessions	Count where volume > 2x 30d avg	Separates one-off spike from accumulation
Up-volume vs down-volume	Sum volume on up days vs down days	Shows whether volume appears on buying days
Volume/float ratio	volume / float	Measures float turnover
Dollar volume/market cap	dollar_volume / market_cap	Measures attention relative to company size
Accumulation streak	Number of days with positive return and above-average volume	Useful for detecting persistent demand
The key distinction is random spike versus sustained accumulation:

Random spike	Sustained accumulation
One huge volume day, then silence	Several above-average volume days
Gap-up fades badly	Closes repeatedly near highs
Volume from social buzz only	Volume follows filings, contracts, earnings, or guidance
Weak dollar volume	Expanding dollar volume
No follow-through	Higher lows and higher closes after catalyst
4. Volatility and compression signals
Volatility compression matters because many large moves happen after a period where price range narrows, sellers dry up, and a catalyst forces repricing.

Track:

Signal	Formula / field
ATR %	ATR_14 / close
ATR percentile	Current ATR% percentile vs prior 252 trading days
Range compression	avg(high-low)_5d / avg(high-low)_20d
Inside day flag	Today’s high < yesterday’s high and today’s low > yesterday’s low
Multiple inside days	Count over last 5/10 sessions
Quiet base length	Number of days in tight range after prior move
Bollinger bandwidth percentile	Current bandwidth vs 1-year history
Realized volatility percentile	10d/20d realized vol vs 1-year range
Useful compression setup fields:

Field	Good research question
atr_pct_percentile	Do big moves occur more often from low-volatility states?
range_compression_5v20	Does tightness before volume expansion improve outcomes?
inside_day_count_10d	Are multiple inside days before catalyst meaningful?
base_depth_pct	Are shallow pullbacks better than deep bases?
days_since_20d_high	Is the stock resting near highs or recovering from collapse?
5. Relative strength signals
For AI-related stocks, relative strength helps distinguish a true leader from a stock merely rising because the whole theme is up.

Track:

Signal	Formula / field
Return vs SPY	Stock return minus SPY return over 5/20/60 days
Return vs QQQ	Stock return minus QQQ return
Return vs sector/theme ETF	Stock return minus relevant semiconductor, software, robotics, infrastructure, or clean-power proxy
Outperformance days	Count of days stock return > QQQ return
Relative strength percentile	Stock’s 20d/60d return percentile within AI-related universe
Beta-adjusted return	Actual return minus expected return based on market beta
Down-market resilience	Stock up on days QQQ/SPY are down
A stock rising during weak market conditions can be important because it suggests stock-specific demand rather than broad market beta. For your database, the most useful field may be:

rs_score = percentile_rank(20d_return_vs_QQQ) + percentile_rank(60d_return_vs_QQQ) + percentile_rank(outperformance_days_20d)

6. Share structure and liquidity signals
Small-cap AI-related stocks can move violently when demand collides with limited supply.

Track:

Signal	Why it matters
Float	Smaller tradable supply can intensify moves
Shares outstanding	Needed to understand dilution and market cap
Market cap	Helps compare size buckets
Average dollar volume	Indicates whether institutions can participate
Float turnover	volume / float; high turnover can signal attention or churn
Short interest	Measures shares sold short; FINRA describes short interest as a snapshot of open short positions on a settlement date. 
Days to cover	Short interest divided by average daily volume; this estimates how many days it would take shorts to cover at normal volume. 
Institutional ownership	Can signal sponsorship, but high ownership can also mean supply if funds exit
Insider ownership	High ownership can reduce float, but insider selling can hurt perception
Features that may support violent moves:

Feature	Mechanism
Low float	Less supply available
Rising dollar volume	More demand entering
High short interest plus positive catalyst	Shorts may need to cover
Limited recent dilution	Less immediate new supply
Tight base before catalyst	Fewer weak holders
Strong relative strength	Buyers already accumulating
Features that increase risk:

Feature	Risk
Very low float and poor liquidity	Manipulation, spreads, halts, slippage
High short interest with weak fundamentals	Bears may be right
Heavy warrants/convertibles	Rally can trigger selling or conversion
Low dollar volume	Hard to validate demand
Frequent offerings	Price strength may attract dilution
7. Dilution and financing risk
This is one of the most important filters for small AI-related stocks. Many bullish-looking setups fail because the company uses the rally to raise capital.

Track:

Signal	Field idea
Recent offerings	offering_last_30d, offering_last_90d, amount raised
Shelf registration	active_shelf_flag, capacity remaining
ATM program	atm_active_flag, amount available, amount sold
Convertible debt	principal, maturity, conversion price
Warrants	number outstanding, exercise price, expiration
Cash runway	cash / quarterly operating cash burn
Debt load	total debt / cash, debt maturity calendar
Going-concern language	binary flag and text severity score
Share count growth	shares outstanding change quarter over quarter
S-3 eligibility / baby shelf constraints	relevant for smaller issuers using shelf registrations; SEC staff interpretations cover Form S-3 shelf rules and related offering limits. 
False-positive avoidance rule: a setup with strong price, volume, and AI narrative should be scored lower if there is an active ATM, recent shelf, large warrant overhang, convertible note reset risk, weak cash runway, or repeated equity issuance.

8. Business and fundamental acceleration
For AI-related small caps, the best fundamental variables are not just revenue growth. You want evidence that AI demand is turning into measurable business.

Track:

Signal	What to store
Revenue growth acceleration	YoY growth, QoQ growth, acceleration vs prior quarter
Gross margin expansion	Current margin and change vs prior periods
Operating leverage	Revenue growth vs expense growth
Backlog growth	Backlog amount and YoY/QoQ change
Bookings growth	New orders, book-to-bill ratio
Guidance raises	Revenue/EPS/EBITDA guidance change
Revenue surprise	Actual vs consensus
EPS surprise	Actual vs consensus
Analyst estimate revisions	30/60/90-day revisions
Segment-level growth	AI, data center, cloud, automation, defense, robotics, power, cooling, or semiconductor segment
Customer concentration	Whether growth depends on one large customer
New customer evidence	Named customer, unnamed customer, pilot, paid deployment, expansion
For AI names, segment-level evidence is crucial. A company saying “AI” is not the same as showing AI-related revenue, backlog, contracts, or customer expansion.

9. News and catalyst signals
Track catalysts as structured events, not just raw headlines.

Useful catalyst categories:

Catalyst type	Structured fields
Customer wins	named customer, size, duration, renewal/expansion
Contract awards	dollar value, term, government/commercial, funded/unfunded
Acquisitions	target, price, financing method, revenue contribution
Partnerships	named partner, commercial terms disclosed or not
Capital injections	strategic investor, amount, discount/premium
Product launches	product category, availability, paying customers
Government awards	agency, amount, phase, follow-on potential
Data center demand	capacity, megawatts, backlog, customer type
AI infrastructure mentions	power, cooling, networking, chips, data centers
Capacity expansion	capex, facility, expected timeline
Management quotes	demand acceleration, customer pull, backlog, visibility
To measure whether a real narrative is emerging:

Narrative field	Example measurement
Catalyst count	Number of AI-relevant events in last 30/60/90 days
Source quality score	SEC filing > earnings call > named customer PR > vague PR
Specificity score	Dollar amount, customer name, timeline, contract term
Repeat mention score	AI theme repeated across filings, calls, and press releases
Business evidence score	Catalyst tied to revenue/backlog/guidance vs pure branding
Market validation	Price/volume follow-through after catalyst
10. SEC filing and quote signals
SEC filings are especially useful because they allow repeatable text analysis. Form 8-K is relevant for many material events; the SEC’s Form 8-K instructions state that, unless otherwise specified, reports are generally due within four business days after the triggering event. 

Track language in:

Filing / source	What to extract
10-K	business description, risk factors, liquidity, customer concentration
10-Q	quarterly acceleration, cash burn, share count, backlog updates
8-K	material agreements, earnings releases, financings, acquisitions
S-1 / S-3	offering capacity, dilution risk
424B prospectus supplements	ATM usage, offering details
DEF 14A	insider ownership, compensation incentives
Earnings calls	management tone, demand language, backlog, customer commentary
Convert language into tags:

Tag	Example text pattern
ai_customer_new	“new customer,” “enterprise AI,” “data center customer”
ai_demand_acceleration	“demand accelerated,” “increased orders,” “pull-forward”
backlog_growth	“record backlog,” “backlog increased”
capacity_expansion	“expanding capacity,” “new facility,” “capex plan”
data_center_exposure	“data center,” “AI infrastructure,” “power density,” “cooling”
government_award	“Department of Defense,” “federal contract,” “grant”
dilution_warning	“may issue,” “ATM,” “shelf,” “warrants,” “convertible notes”
going_concern	“substantial doubt,” “continue as a going concern”
customer_concentration	“major customer,” “customer accounted for”
risk_factor_new	New or expanded risk language
11. False-positive signals
These often look bullish but may be misleading:

Signal	Why misleading
One-day volume spike	Could be news reaction, promotion, or short-term churn
Low-float move alone	Can be manipulation rather than accumulation
Gap-up that fades	Shows supply at higher prices
Weak dollar volume	Share volume can look large when stock price is tiny
Vague AI press release	No customer, revenue, contract, or deployment evidence
Social-media-only move	Often lacks durable institutional demand
Near-52-week-high without context	May be extended, not early
Sector label only	“AI-related” label may not translate to revenue
High short interest alone	Shorts may be right if fundamentals are weak
High volume after dilution filing	Could be distribution, not accumulation
Revenue growth from acquisition only	May not indicate organic acceleration
Backlog without margins	Growth can be low quality
Partnership with no economics	Branding value may exceed financial value
12. Best outcome labels
For every observation date, calculate forward outcomes. This lets you compare “what the setup looked like” before winners and losers.

Core labels:

Outcome label	Formula / definition
5-day return	close_t+5 / close_t - 1
10-day return	close_t+10 / close_t - 1
21-day return	About one trading month
63-day return	About one trading quarter
Max gain 21d / 63d	Highest high over forward window vs entry close
Max drawdown 21d / 63d	Lowest low over forward window vs entry close
Days to peak	Number of trading days until max high
Days to failure	Days until drawdown exceeds threshold
Hit +25% / +50% / +100%	Binary outcome
Fell -25%	Binary failure outcome
Outperformed QQQ	Forward return minus QQQ return
Tradable move before failure	Hit +25% before falling -25%, for example
Gap-and-fade label	Gap up but closes weak and fails follow-through
Sustained trend label	Higher close after 5/10/21 days with controlled drawdown
A very useful label set:

max_gain_21d, max_drawdown_21d, hit_50pct_before_down_25pct, forward_return_vs_QQQ_21d, days_to_peak_63d.

13. Winner vs loser research framework
Build observations by date, not just by company. A single stock can produce multiple setups over time.

Useful comparison questions:

Research question	Why useful
Did winners have stronger 20d/60d relative strength before the move?	Tests whether leadership preceded the breakout
Did winners show multi-day volume accumulation, not just one spike?	Separates durable demand from noise
Did winners have lower dilution risk?	Tests whether financing overhang killed setups
Did winners have AI evidence in filings before press coverage?	Looks for early narrative formation
Did winners close near highs on catalyst days?	Measures demand acceptance
Did failed setups have gap-and-fade behavior?	Identifies exhaustion
Did winners have accelerating revenue/backlog/bookings?	Separates real business traction from theme speculation
Did high short interest help only when price/volume confirmed?	Avoids treating short interest alone as bullish
Did winners outperform QQQ before the catalyst?	Tests stock-specific strength
Did the best moves come from compression followed by expansion?	Tests volatility regime change
A clean framework:

Define AI-related universe using business tags, not hype labels.

Create daily observations for each stock.

Store price, volume, volatility, relative strength, share structure, filings, fundamentals, and catalysts.

Label forward outcomes.

Compare winners, failures, and temporary spikes.

Run analysis by market-cap bucket, float bucket, liquidity bucket, and catalyst type.

14. Final ranked list: top 25 signals to track first
20-day return vs QQQ

60-day return vs QQQ

Close location value on high-volume days

Volume vs 30-day average

Volume vs 90-day average

Dollar volume

5-day average dollar volume acceleration

Number of high-volume up days in last 20 sessions

Volume/float ratio

Distance from 52-week high

Breakout above 50-day high

Gap-up that closes near high

Gap-up that fades

ATR percentage

ATR percentile vs 1-year history

Range compression before volume expansion

Float

Short interest as % of float

Days to cover

Active shelf / ATM / recent offering flag

Warrant and convertible overhang

Cash runway

Revenue growth acceleration

Backlog/bookings/guidance acceleration

AI catalyst specificity score: named customer, dollar value, contract term, revenue link

The highest-priority combined setup to study is:

Strong relative strength + repeated high-volume up days + close near highs + volatility compression breakout + real AI business catalyst + low dilution overhang.

The highest-priority failure pattern to study is:

Huge one-day AI headline spike + weak close + low dollar volume + active financing overhang + vague catalyst + no fundamental acceleration.

This is general information only and not financial advice. For personal guidance, please talk to a licensed professional.

What part of the database do you want to design next: the actual column schema, the scoring model, or the future-outcome labels?


give the column schema and develop a scoring model based on these factors

AI Small-Cap Research Database Schema + Scoring Framework
This framework is designed for:

longitudinal research

daily observations

pre-breakout behavior analysis

winner vs loser comparison

AI-related small and mid-cap equities

factor ranking and predictive modeling

The goal is NOT stock selection.
The goal is identifying which combinations of observable signals historically preceded:

strong continuation

temporary spikes

failed breakouts

dilution collapses

sustainable multi-month runs

1. Database Architecture
Use a daily snapshot model.

Each row should represent:

(stock_id, trading_date)
Example:

ticker	date
XYZ	2026-05-16
XYZ	2026-05-17
ABC	2026-05-17
This allows:

rolling feature calculations

event studies

forward outcome labeling

machine learning later

2. Recommended Table Structure
You should split into:

Table	Purpose
daily_market_features	technical/price/volume data
fundamental_features	quarterly business metrics
filing_features	SEC extraction/tags
catalyst_events	news/catalyst events
share_structure_features	float, short interest, dilution
forward_labels	future outcomes
scoring_snapshots	factor scores over time
3. Core Daily Market Feature Schema
Table: daily_market_features
Column	Type	Description
stock_id	string	internal ID
ticker	string	ticker
date	date	trading day
close	float	closing price
open	float	opening price
high	float	intraday high
low	float	intraday low
volume	int64	shares traded
dollar_volume	float	close × volume
market_cap	float	market capitalization
float_shares	float	public float
shares_outstanding	float	total shares
avg_volume_30d	float	rolling average
avg_volume_90d	float	rolling average
avg_dollar_volume_30d	float	rolling average
return_1d	float	daily return
return_5d	float	5-day return
return_20d	float	20-day return
return_60d	float	60-day return
return_90d	float	90-day return
gap_pct	float	open vs prior close
intraday_range_pct	float	(high-low)/close
close_location_value	float	close near high/low
fade_from_high_pct	float	weakness after spike
dist_20d_high	float	distance from 20d high
dist_50d_high	float	distance from 50d high
dist_52w_high	float	distance from yearly high
breakout_20d_flag	bool	close > 20d high
breakout_50d_flag	bool	close > 50d high
breakout_52w_flag	bool	close > 52w high
atr_14_pct	float	ATR normalized
atr_percentile_252d	float	ATR percentile
inside_day_flag	bool	compression signal
range_compression_ratio	float	5d vs 20d range
bollinger_bandwidth	float	volatility compression
realized_vol_20d	float	realized volatility
rel_strength_vs_spy_20d	float	relative strength
rel_strength_vs_qqq_20d	float	relative strength
rel_strength_vs_sector_20d	float	relative strength
outperform_days_20d	int	days outperforming market
volume_vs_30d	float	current/average
volume_vs_90d	float	current/average
volume_acceleration_5v20	float	accumulation
up_volume_ratio_20d	float	up/down volume
volume_float_ratio	float	volume/float
dollar_volume_marketcap	float	liquidity intensity
high_volume_days_20d	int	accumulation count
accumulation_days_20d	int	strong close + high vol
4. Share Structure & Liquidity Schema
Table: share_structure_features
Column	Type
stock_id	string
date	date
float_shares	float
shares_outstanding	float
insider_ownership_pct	float
institutional_ownership_pct	float
short_interest_shares	float
short_interest_pct_float	float
days_to_cover	float
float_turnover_20d	float
share_count_growth_qoq	float
warrant_shares	float
warrant_overhang_pct	float
convertible_debt_amt	float
convert_price	float
recent_offering_flag	bool
offering_size	float
atm_program_flag	bool
shelf_registration_flag	bool
shelf_capacity_remaining	float
reverse_split_history_flag	bool
5. Fundamental Acceleration Schema
Table: fundamental_features
Column	Type
stock_id	string
quarter	date
revenue	float
revenue_growth_yoy	float
revenue_growth_qoq	float
revenue_acceleration	float
gross_margin	float
gross_margin_change	float
operating_margin	float
ebitda_margin	float
eps	float
eps_surprise_pct	float
revenue_surprise_pct	float
analyst_revision_30d	float
analyst_revision_90d	float
backlog	float
backlog_growth	float
bookings	float
bookings_growth	float
guidance_raise_flag	bool
customer_count_growth	float
recurring_revenue_pct	float
ai_segment_revenue_pct	float
data_center_revenue_pct	float
capex_growth	float
cash	float
debt	float
cash_burn_quarterly	float
cash_runway_quarters	float
6. Catalyst Event Schema
Table: catalyst_events
Each event gets a row.

Column	Type
event_id	string
stock_id	string
event_date	date
event_type	category
source_type	category
named_customer_flag	bool
dollar_value_disclosed	bool
contract_value	float
government_contract_flag	bool
acquisition_flag	bool
partnership_flag	bool
ai_infrastructure_flag	bool
data_center_flag	bool
cooling_power_flag	bool
capacity_expansion_flag	bool
management_bullish_score	float
catalyst_specificity_score	float
narrative_strength_score	float
follow_through_return_5d	float
follow_through_volume_5d	float
7. SEC Filing NLP Feature Schema
Table: filing_features
Column	Type
filing_id	string
stock_id	string
filing_date	date
filing_type	string
ai_mentions	int
data_center_mentions	int
backlog_mentions	int
customer_mentions	int
demand_acceleration_mentions	int
supply_constraint_mentions	int
capacity_expansion_mentions	int
dilution_mentions	int
going_concern_mentions	int
financing_risk_score	float
optimism_score	float
caution_score	float
management_confidence_score	float
new_risk_factor_flag	bool
ai_revenue_language_flag	bool
named_customer_language_flag	bool
backlog_growth_language_flag	bool
8. Forward Outcome Labels
Table: forward_labels
Column	Type
stock_id	string
observation_date	date
forward_return_5d	float
forward_return_10d	float
forward_return_21d	float
forward_return_63d	float
max_gain_21d	float
max_gain_63d	float
max_drawdown_21d	float
max_drawdown_63d	float
days_to_peak_63d	int
days_to_failure	int
hit_25pct_flag	bool
hit_50pct_flag	bool
hit_100pct_flag	bool
failed_minus25pct_flag	bool
outperformed_qqq_21d	bool
tradable_move_before_failure	bool
sustained_breakout_flag	bool
pump_and_dump_flag	bool
9. Research Scoring Model
You want a multi-factor weighted score.

NOT a prediction engine initially.

Start with:

0–100 composite score
broken into:

Subscore	Weight
Price Strength	20%
Accumulation	20%
Volatility Structure	10%
Relative Strength	15%
Share Structure	10%
Fundamental Acceleration	15%
Catalyst Quality	5%
Dilution Risk Penalty	-15%
10. Price Strength Score (0–100)
Inputs
Signal	Weight
20d return percentile	25%
60d return percentile	20%
Distance from 52w high	15%
Breakout flags	20%
Close location value	10%
Gap follow-through	10%
Example Formula
price_score =
0.25 * pct_rank(return_20d)
+ 0.20 * pct_rank(return_60d)
+ 0.15 * pct_rank(-dist_52w_high)
+ 0.20 * breakout_score
+ 0.10 * close_location_value
+ 0.10 * gap_followthrough_score
11. Accumulation Score
This is one of the MOST important scores.

Inputs
Signal	Weight
Volume vs 30d	20%
Volume vs 90d	15%
Dollar volume acceleration	20%
High-volume up days	20%
Up/down volume ratio	15%
Volume/float ratio	10%
Interpretation
Score	Meaning
80+	likely sustained accumulation
60–80	institutional interest possible
40–60	neutral
<40	weak participation
12. Volatility Compression Score
Goal:

Detect quiet bases BEFORE expansion.

Inputs
Signal	Weight
ATR percentile	35%
Bollinger bandwidth percentile	25%
Range compression ratio	25%
Inside-day count	15%
Lower volatility = higher score.

13. Relative Strength Score
Inputs
Signal	Weight
RS vs QQQ 20d	40%
RS vs SPY 20d	25%
RS vs sector ETF	20%
Outperform days	15%
Stocks that rise while markets weaken often deserve higher ranking.

14. Share Structure Score
This should reward:

controlled float

sufficient liquidity

manageable short positioning

limited dilution

Inputs
Signal	Weight
Float size percentile	20%
Dollar volume adequacy	25%
Float turnover	20%
Short interest quality	15%
Institutional ownership trend	10%
Insider ownership	10%
Avoid rewarding EXTREME illiquidity.

Very low float alone should NOT produce a high score.

15. Fundamental Acceleration Score
This separates:

real AI business traction
vs
AI marketing narrative
Inputs
Signal	Weight
Revenue acceleration	25%
Backlog/bookings growth	20%
Guidance raises	15%
Margin expansion	15%
Analyst revisions	10%
Segment AI/data center growth	15%
16. Catalyst Quality Score
You want to rank:

credible catalysts
vs
weak promotional catalysts
High-scoring catalysts
Catalyst	Why
Named customer	Verifiable
Dollar value disclosed	Quantifiable
Multi-year contract	Durable
Government award	Harder to fake
Capacity expansion	Demand evidence
Earnings guidance raise	Strong confirmation
Low-scoring catalysts
Catalyst	Why
“Exploring AI opportunities”	vague
No economics disclosed	weak
Social hype only	unstable
Generic partnership PR	low informational value
17. Dilution Risk Penalty Model
This is CRITICAL.

Many failed AI small-cap moves die here.

Penalty Inputs
Signal	Penalty
Active ATM	-15
Recent offering <90d	-15
Large warrant overhang	-10
Convertible debt	-10
Cash runway <2 quarters	-20
Going concern language	-25
Share count growth >20% YoY	-15
18. Final Composite Score
Formula
composite_score =
0.20 * price_score
+ 0.20 * accumulation_score
+ 0.10 * volatility_score
+ 0.15 * relative_strength_score
+ 0.10 * share_structure_score
+ 0.15 * fundamental_score
+ 0.05 * catalyst_score
- dilution_penalty
Normalize to:

0–100
19. Suggested Interpretation Bands
Score	Interpretation
85–100	rare high-quality setup cluster
70–85	strong multi-factor alignment
55–70	mixed but interesting
40–55	weak/neutral
<40	low-quality setup historically
20. Most Important Research Insight
The best-performing AI-related small caps usually do NOT exhibit just one feature.

The strongest historical setups often combine:

Cluster	Why important
Relative strength	demand already emerging
Sustained accumulation	repeated buying pressure
Compression before breakout	supply absorbed
Strong catalyst specificity	narrative credibility
Fundamental acceleration	business validation
Controlled dilution risk	rally sustainability
Meanwhile, many failed setups show:

Failure cluster	Why dangerous
One-day volume spike	temporary attention
Weak close after gap	distribution
Active ATM/shelf	supply overhang
Vague AI language	no business evidence
Weak dollar volume	poor liquidity quality
No follow-through	narrative failed
This is general information only and not financial advice. For personal guidance, please talk to a licensed professional.


turn this entire series of responses into a single document that i can download

AI Small-Cap Research Framework
Signals, Database Schema, and Multi-Factor Scoring Model
For Longitudinal Research on AI-Related Stocks
Purpose of This Framework
This document is designed to help build a longitudinal research database for studying small and mid-sized AI-related stocks.

The objective is NOT:

stock recommendations

buy/sell signals

current stock picks

investment advice

The objective IS:

identifying recurring characteristics before major stock moves

comparing future winners vs failed setups

understanding accumulation, narrative emergence, and dilution risk

creating structured datasets for quantitative research

This framework focuses on:

price behavior

volume behavior

volatility compression

relative strength

liquidity and float structure

short interest

financing risk

fundamental acceleration

SEC filing language

catalyst development

future outcome labeling

SECTION 1 — Core Signal Categories
The most useful signals generally fall into these categories:

Category	What It Measures	Why It Matters
Price behavior	Market repricing	Large moves often begin with relative strength and breakouts
Volume / accumulation	Demand persistence	Sustained volume matters more than one-day spikes
Volatility structure	Compression before expansion	Quiet bases often precede explosive moves
Relative strength	Leadership vs market	Strong stocks often outperform before major breakouts
Share structure	Supply constraints	Float and liquidity heavily influence small-cap behavior
Short interest	Bearish positioning	Can amplify upside if catalysts emerge
Dilution risk	Financing pressure	Many small-cap rallies fail because companies raise capital
Fundamental acceleration	Business validation	AI narratives need measurable revenue evidence
Catalyst emergence	Narrative formation	Contracts, customers, and infrastructure demand matter
SEC filing language	Management disclosure changes	Filings often reveal demand shifts early
SECTION 2 — Price Movement Signals
Core Price Metrics
Track multiple time horizons:

Signal
1-day return
5-day return
20-day return
60-day return
90-day return
Relative Position Metrics
Signal	Interpretation
Distance from 20-day high	Near highs often indicates strength
Distance from 50-day high	Measures intermediate trend
Distance from 52-week high	Important for momentum analysis
Breakout Signals
Track:

breakout above 20-day high

breakout above 50-day high

breakout above 52-week high

Gap Behavior
Measure:

(open / prior close) - 1
Key distinction:

Strong Gap	Weak Gap
Closes near highs	Fades intraday
Follow-through next day	Immediate reversal
High dollar volume	Weak liquidity
Close Location Value (CLV)
Formula:

(close - low) / (high - low)
Interpretation:

CLV	Meaning
Near 1.0	Strong close
Near 0.0	Weak close
SECTION 3 — Volume and Accumulation Signals
Volume is one of the most important research categories.

Core Volume Signals
Signal
Volume vs 30-day average
Volume vs 90-day average
Dollar volume
Volume acceleration
Volume/float ratio
Dollar volume/market cap
Sustained Accumulation Signals
Track:

number of high-volume up days

consecutive accumulation days

multi-day volume acceleration

up-volume vs down-volume

Distinguishing Random Spikes vs Real Accumulation
Random Spike	Sustained Accumulation
One-day volume only	Multiple high-volume sessions
Weak follow-through	Persistent buying
Social-media driven	Supported by filings/contracts
Weak dollar volume	Expanding dollar volume
SECTION 4 — Volatility and Compression Signals
Large moves often emerge from low-volatility compression.

Key Compression Signals
Signal
ATR %
ATR percentile
Bollinger bandwidth
Range compression ratio
Inside-day count
Quiet-base duration
ATR Percentage
Formula:

ATR_14 / close
ATR Percentile
Measures how current volatility compares to prior 252 sessions.

Compression Logic
Compression State	Potential Meaning
Low volatility + rising RS	Potential setup formation
Tight ranges + rising volume	Supply absorption
Multiple inside days	Energy buildup
SECTION 5 — Relative Strength Signals
Relative strength is critical.

Core RS Metrics
Signal
Return vs SPY
Return vs QQQ
Return vs sector ETF
Outperform days
Relative strength percentile
Important Observation
Stocks rising while the market weakens may indicate:

institutional demand

stock-specific accumulation

early leadership

SECTION 6 — Share Structure and Liquidity Signals
Small-cap AI stocks can move violently because of float dynamics.

Core Metrics
Signal
Float
Shares outstanding
Market cap
Dollar volume
Float turnover
Short interest
Days to cover
Institutional ownership
Insider ownership
Features Supporting Violent Moves
Feature	Why It Matters
Low float	Limited supply
Rising dollar volume	New demand entering
High short interest	Potential squeeze fuel
Tight float turnover	Faster repricing
Features Increasing Risk
Risk Feature
Extremely low liquidity
Frequent offerings
Large warrant overhang
Heavy convertible debt
SECTION 7 — Dilution and Financing Risk
This is one of the most important failure variables.

Track:
Signal
Shelf registrations
ATM programs
Convertible debt
Warrants
Recent offerings
Share count growth
Cash runway
Debt load
Going concern language
Why This Matters
Many AI-related small-cap rallies fail because:

companies need capital

rallies attract financing activity

new supply overwhelms demand

SECTION 8 — Business and Fundamental Acceleration
The best AI-related moves often include measurable business improvement.

Core Metrics
Signal
Revenue growth acceleration
Gross margin expansion
Operating leverage
Backlog growth
Bookings growth
Guidance raises
Revenue surprises
EPS surprises
Analyst estimate revisions
Segment-level AI growth
Segment-Level Tracking
Especially important:

AI infrastructure

data centers

cooling/power

semiconductor exposure

robotics

enterprise AI

automation

SECTION 9 — News and Catalyst Signals
Track structured catalysts, not just headlines.

High-Quality Catalyst Types
Catalyst
Named customer wins
Government contracts
Capacity expansion
Strategic partnerships
Product launches
Data center demand
AI infrastructure demand
Acquisitions
Guidance raises
Catalyst Quality Variables
Variable
Named customer flag
Dollar value disclosed
Contract duration
Revenue linkage
Follow-through volume
Follow-through returns
SECTION 10 — SEC Filing and Quote Signals
SEC filings often reveal narrative shifts early.

Important Filing Types
Filing
10-K
10-Q
8-K
S-1
S-3
424B
DEF 14A
Useful NLP Tags
Tag
AI mentions
Data center mentions
Backlog mentions
Demand acceleration mentions
Capacity expansion mentions
Dilution mentions
Going concern mentions
Example Structured Flags
Flag
ai_revenue_language_flag
named_customer_language_flag
backlog_growth_language_flag
financing_risk_flag
SECTION 11 — False-Positive Signals
These frequently fail.

Signal	Risk
One-day volume spike	Temporary attention
Gap-up fade	Distribution
Weak dollar volume	Poor liquidity
Vague AI PR	No real evidence
Social-media-only move	Unstable
High short interest alone	Not predictive
Sector label without revenue	Narrative inflation
SECTION 12 — Outcome Labels
Every observation should have forward outcome labels.

Core Forward Metrics
Metric
5-day return
10-day return
21-day return
63-day return
Max gain
Max drawdown
Days to peak
Days to failure
Binary Outcome Flags
Flag
Hit +25%
Hit +50%
Hit +100%
Fell -25%
Outperformed QQQ
Tradable move before failure
SECTION 13 — Winner vs Loser Research Framework
Compare:
Research Question
Did winners show sustained accumulation?
Did winners outperform QQQ before breakout?
Did winners have lower dilution risk?
Did winners show filing-language acceleration?
Did failed setups fade after gaps?
Did winners emerge from volatility compression?
SECTION 14 — Database Architecture
Use a:

(stock_id, trading_date)
daily snapshot structure.

SECTION 15 — Recommended Tables
Table
daily_market_features
share_structure_features
fundamental_features
catalyst_events
filing_features
forward_labels
scoring_snapshots
SECTION 16 — Daily Market Feature Schema
Table: daily_market_features
Column
stock_id
ticker
date
open
high
low
close
volume
dollar_volume
market_cap
float_shares
shares_outstanding
return_1d
return_5d
return_20d
return_60d
return_90d
gap_pct
intraday_range_pct
close_location_value
fade_from_high_pct
dist_20d_high
dist_50d_high
dist_52w_high
breakout_20d_flag
breakout_50d_flag
breakout_52w_flag
atr_14_pct
atr_percentile_252d
inside_day_flag
range_compression_ratio
bollinger_bandwidth
realized_vol_20d
rel_strength_vs_spy_20d
rel_strength_vs_qqq_20d
rel_strength_vs_sector_20d
outperform_days_20d
volume_vs_30d
volume_vs_90d
volume_acceleration_5v20
up_volume_ratio_20d
volume_float_ratio
dollar_volume_marketcap
high_volume_days_20d
accumulation_days_20d
SECTION 17 — Share Structure Schema
Table: share_structure_features
Column
float_shares
shares_outstanding
insider_ownership_pct
institutional_ownership_pct
short_interest_shares
short_interest_pct_float
days_to_cover
float_turnover_20d
share_count_growth_qoq
warrant_shares
warrant_overhang_pct
convertible_debt_amt
convert_price
recent_offering_flag
atm_program_flag
shelf_registration_flag
reverse_split_history_flag
SECTION 18 — Fundamental Feature Schema
Table: fundamental_features
Column
revenue
revenue_growth_yoy
revenue_growth_qoq
revenue_acceleration
gross_margin
gross_margin_change
operating_margin
ebitda_margin
eps
eps_surprise_pct
revenue_surprise_pct
analyst_revision_30d
analyst_revision_90d
backlog
backlog_growth
bookings
bookings_growth
guidance_raise_flag
recurring_revenue_pct
ai_segment_revenue_pct
data_center_revenue_pct
cash
debt
cash_burn_quarterly
cash_runway_quarters
SECTION 19 — Catalyst Event Schema
Table: catalyst_events
Column
event_id
stock_id
event_date
event_type
source_type
named_customer_flag
dollar_value_disclosed
contract_value
government_contract_flag
acquisition_flag
partnership_flag
ai_infrastructure_flag
data_center_flag
cooling_power_flag
capacity_expansion_flag
management_bullish_score
catalyst_specificity_score
narrative_strength_score
follow_through_return_5d
follow_through_volume_5d
SECTION 20 — Filing NLP Feature Schema
Table: filing_features
Column
filing_id
stock_id
filing_date
filing_type
ai_mentions
data_center_mentions
backlog_mentions
customer_mentions
demand_acceleration_mentions
supply_constraint_mentions
capacity_expansion_mentions
dilution_mentions
going_concern_mentions
financing_risk_score
optimism_score
caution_score
management_confidence_score
new_risk_factor_flag
ai_revenue_language_flag
named_customer_language_flag
backlog_growth_language_flag
SECTION 21 — Forward Label Schema
Table: forward_labels
Column
forward_return_5d
forward_return_10d
forward_return_21d
forward_return_63d
max_gain_21d
max_gain_63d
max_drawdown_21d
max_drawdown_63d
days_to_peak_63d
days_to_failure
hit_25pct_flag
hit_50pct_flag
hit_100pct_flag
failed_minus25pct_flag
outperformed_qqq_21d
tradable_move_before_failure
sustained_breakout_flag
pump_and_dump_flag
SECTION 22 — Multi-Factor Scoring Model
Use a composite 0–100 score.

Weight Structure
Subscore	Weight
Price Strength	20%
Accumulation	20%
Volatility Structure	10%
Relative Strength	15%
Share Structure	10%
Fundamental Acceleration	15%
Catalyst Quality	5%
Dilution Risk Penalty	-15%
SECTION 23 — Price Strength Score
Inputs
Signal	Weight
20d return percentile	25%
60d return percentile	20%
Distance from 52w high	15%
Breakout flags	20%
Close location value	10%
Gap follow-through	10%
Example Formula
price_score =
0.25 * pct_rank(return_20d)
+ 0.20 * pct_rank(return_60d)
+ 0.15 * pct_rank(-dist_52w_high)
+ 0.20 * breakout_score
+ 0.10 * close_location_value
+ 0.10 * gap_followthrough_score
SECTION 24 — Accumulation Score
Inputs
Signal	Weight
Volume vs 30d	20%
Volume vs 90d	15%
Dollar volume acceleration	20%
High-volume up days	20%
Up/down volume ratio	15%
Volume/float ratio	10%
Interpretation
Score	Meaning
80+	Strong sustained accumulation
60–80	Possible institutional demand
40–60	Neutral
<40	Weak participation
SECTION 25 — Volatility Compression Score
Inputs
Signal	Weight
ATR percentile	35%
Bollinger bandwidth percentile	25%
Range compression ratio	25%
Inside-day count	15%
Lower volatility should produce higher scores.

SECTION 26 — Relative Strength Score
Inputs
Signal	Weight
RS vs QQQ	40%
RS vs SPY	25%
RS vs sector ETF	20%
Outperform days	15%
SECTION 27 — Share Structure Score
Inputs
Signal	Weight
Float size percentile	20%
Dollar volume adequacy	25%
Float turnover	20%
Short interest quality	15%
Institutional ownership trend	10%
Insider ownership	10%
Avoid rewarding extreme illiquidity.

SECTION 28 — Fundamental Acceleration Score
Inputs
Signal	Weight
Revenue acceleration	25%
Backlog/bookings growth	20%
Guidance raises	15%
Margin expansion	15%
Analyst revisions	10%
AI/data-center segment growth	15%
SECTION 29 — Catalyst Quality Score
High-Quality Catalysts
Catalyst
Named customer
Dollar value disclosed
Multi-year contract
Government award
Capacity expansion
Guidance raise
Low-Quality Catalysts
Catalyst
Generic AI PR
Undefined partnership
Social hype
No economics disclosed
SECTION 30 — Dilution Risk Penalty Model
Penalty Inputs
Signal	Penalty
Active ATM	-15
Recent offering	-15
Large warrant overhang	-10
Convertible debt	-10
Cash runway <2 quarters	-20
Going concern language	-25
Share count growth >20%	-15
SECTION 31 — Final Composite Formula
composite_score =
0.20 * price_score
+ 0.20 * accumulation_score
+ 0.10 * volatility_score
+ 0.15 * relative_strength_score
+ 0.10 * share_structure_score
+ 0.15 * fundamental_score
+ 0.05 * catalyst_score
- dilution_penalty
Normalize to:

0–100
SECTION 32 — Interpretation Bands
Score	Interpretation
85–100	Rare high-quality setup cluster
70–85	Strong multi-factor alignment
55–70	Mixed but interesting
40–55	Weak/neutral
<40	Historically low-quality setup
SECTION 33 — Most Important Research Insight
The strongest AI-related small-cap moves usually combine:

relative strength

sustained accumulation

volatility compression

catalyst specificity

fundamental acceleration

manageable dilution risk

The weakest setups often combine:

one-day hype spikes

vague AI narratives

weak liquidity

active financing risk

failed gap-ups

poor follow-through

Suggested Next Steps
Potential next projects:

SQL schema generation

PostgreSQL table creation scripts

Python feature-engineering pipeline

SEC filing NLP extraction system

Event-driven catalyst parser

Backtesting framework

XGBoost / LightGBM predictive modeling

Factor importance analysis

Clustering of winner archetypes

Regime-specific scoring models

This is general information only and not financial advice. For personal guidance, please talk to a licensed professional.

How would you rate this GPT so far?

