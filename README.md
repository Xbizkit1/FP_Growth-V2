# BasketIQ — FP-Growth Retail Market Basket Analyzer

Open `index.html` in a modern browser. The application includes and analyzes the public [Kaggle Groceries dataset](https://www.kaggle.com/datasets/heeraldedhia/groceries-dataset) locally in the browser. The source contains 38,765 product rows and is licensed GPL-2.0 by its Kaggle publisher, Heeral Dedhia.

## Included requirements

- A stated store-manager decision question and business overview KPIs with population and scope definitions.
- Three interactive visual analyses: purchased products, frequent combinations, and a confidence/lift rule comparison.
- A shopping-month filter; dashboard metrics change with each selection.
- Configurable FP-Growth and K-Means actions; K-Means shows segment size and within-cluster squared error.
- K-Means segment profiles with segment-specific association rules and Apriori vs FP-Growth benchmarking by segment.
- Pattern-quality check, limitation statement, rule table, and two actionable business insights.
- CSV import with a helpful error for missing `transaction_id` or `item` columns.
- Built-in offline Kaggle data, so no Kaggle account, API key, web server, or network connection is needed to run it after download.

The Kaggle source does not include receipt IDs. For analysis, the app derives a basket from `Member_number + Date`; that grouping is identified in the interface and is a limitation to consider. The app also includes a Central Convenience Store Philippines sample with 3,600 synthetic transactions, 698 simulated customers, real product and brand names, and illustrative unit prices; it is not actual store sales or official pricing. CSV imports can use `transaction_id,item` (with optional `date`) or Kaggle's `Member_number,Date,itemDescription` columns. Rows with blank IDs or item values are discarded; repeated products within a basket are deduplicated. No outcome label is used.
