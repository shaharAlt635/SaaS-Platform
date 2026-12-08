import { TrendChart } from "@/components/charts/trend-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { DailyPoint } from "@/domain/analytics";

export function MetricChartCard({ series, description }: { series: DailyPoint[]; description: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Events per day</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <TrendChart data={series.map((point) => ({ date: point.date, value: point.events }))} label="Events" height={300} />
      </CardContent>
    </Card>
  );
}
