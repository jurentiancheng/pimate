import { Link } from 'react-router-dom';
import { Empty } from '../components/ui';

export default function NotFoundPage() {
  return (
    <div className="page">
      <Empty>
        <div className="empty-title">页面不存在</div>
        <div className="muted small">这个地址没有对应的页面</div>
        <Link className="btn btn-primary" to="/projects">
          返回项目列表
        </Link>
      </Empty>
    </div>
  );
}
