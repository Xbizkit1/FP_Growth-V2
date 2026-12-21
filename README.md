# BasketIQ — FP-Growth Retail Market Basket Analyzer

Open `index.html` in a modern browser. The application includes and analyzes the public [Kaggle Groceries dataset](https://www.kaggle.com/datasets/heeraldedhia/groceries-dataset) locally in the browser. The source contains 38,765 product rows and is licensed GPL-2.0 by its Kaggle publisher, Heeral Dedhia.

## Included requirements

- A stated store-manager decision question and business overview KPIs with population and scope definitions.
- Three interactive visual analyses: purchased products, frequent combinations, and a confidence/lift rule comparison.
- A shopping-month filter; dashboard metrics change with each selection.
- Configurable FP-Growth and K-Means actions, with an elbow chart, silhouette scores, and a recommended K.
- K-Means segment profiles with segment-specific frequent combinations and association rules, plus Apriori vs FP-Growth benchmarking by segment.
- Pattern-quality check, limitation statement, rule table, and two actionable business insights.
- CSV import with a helpful error for missing `transaction_id` or `item` columns.
- Built-in offline Kaggle data, so no Kaggle account, API key, web server, or network connection is needed to run it after download.

The Kaggle source does not include receipt IDs. For analysis, the app derives a basket from `Member_number + Date`; that grouping is identified in the interface and is a limitation to consider. The Central Convenience Store Philippines sample contains 1,800 synthetic transactions and 441 simulated customers. Product names and prices are illustrative and do not represent actual store sales or official pricing.

CSV imports accept `transaction_id,item` with optional `date,customer_id,quantity,unit_price,status`, or Kaggle's `Member_number,Date,itemDescription` columns. The dataset documentation shows the source, cleaned row count, date span, and removal counts. Blank identifiers and items, cancelled or returned rows, non-positive quantities or supplied prices, and duplicate rows are removed. Dates accept ISO, day-month-year with hyphens, or month/day/year with slashes.

Rule mining uses binary product presence within each basket. K-Means uses standardized variable features for basket size, spend, customer purchase frequency, and recency where available. Frequency counts distinct customer baskets in the selected period, and recency measures days before the latest basket date. Missing feature values are filled with the feature mean. The elbow estimate uses the bend in squared error across K=2–5, and the recommendation selects the highest silhouette within one K of the elbow. Silhouette uses up to 250 evenly spaced baskets. Segment support is calculated within each segment. Association rules describe co-purchases and do not establish causation.

Run the automated analytics checks with `node tests/analytics.test.cjs`.

## Google Colab

Open [Google Colab](https://colab.research.google.com/), select **File → Upload notebook**,
and upload `BasketIQ_Colab.ipynb`. Select **Runtime → Run all`, then upload
`central-convenience-store-ph-synthetic.csv` when prompted. The notebook includes
step-by-step explanations, charts, segment profiles, association rules, and CSV exports.
To regenerate it after editing the notebook content, run `python build_colab.py`.
